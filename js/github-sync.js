const SETTINGS_STORAGE_KEY = 'chef_settings_v1';

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const rawModel = parsed.geminiModel || '';
    const geminiModel = (!rawModel || rawModel.startsWith('gemini-2.5-'))
      ? 'gemini-3.5-flash-lite'
      : rawModel;
    return {
      geminiApiKey: parsed.geminiApiKey || '',
      geminiModel,
      githubToken: parsed.githubToken || '',
      githubRepo: parsed.githubRepo || 'divingegg/who-is-the-chef',
      githubBranch: parsed.githubBranch || 'main',
      lastSyncedAt: parsed.lastSyncedAt || null
    };
  } catch {
    return {
      geminiApiKey: '',
      geminiModel: 'gemini-3.5-flash-lite',
      githubToken: '',
      githubRepo: 'divingegg/who-is-the-chef',
      githubBranch: 'main',
      lastSyncedAt: null
    };
  }
}

export function saveSettings(next) {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
}

function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodeBase64Utf8(b64) {
  const clean = b64.replace(/\s/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function ghHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28'
  };
}

export async function testGitHubConnection({ githubToken, githubRepo, githubBranch = 'main' }) {
  if (!githubToken || !githubRepo) {
    throw new Error('請填寫 GitHub Token 與 Repo（格式：帳號/倉庫名）');
  }
  const cleanRepo = githubRepo.trim();
  const res = await fetch(`https://api.github.com/repos/${cleanRepo}`, {
    headers: ghHeaders(githubToken.trim())
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.message || `GitHub 連線失敗 (${res.status})`);
  }
  const repoInfo = await res.json();
  return {
    fullName: repoInfo.full_name,
    private: Boolean(repoInfo.private),
    defaultBranch: repoInfo.default_branch || githubBranch
  };
}

export async function pullMonthFromGitHub({ githubToken, githubRepo, githubBranch = 'main', yearMonth }) {
  if (!githubToken || !githubRepo) {
    throw new Error('尚未設定 GitHub Token 或 Repo');
  }
  const cleanRepo = githubRepo.trim();
  const path = `data/diet_${yearMonth}.json`;
  const url = `https://api.github.com/repos/${cleanRepo}/contents/${encodeURIComponent(path)}?ref=${encodeURIComponent(githubBranch)}`;
  const res = await fetch(url, { headers: ghHeaders(githubToken.trim()) });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.message || `讀取雲端紀錄失敗 (${res.status})`);
  }
  const data = await res.json();
  const jsonStr = decodeBase64Utf8(data.content);
  return JSON.parse(jsonStr);
}

async function upsertFileViaContentsApi({ token, repo, branch, path, content, message }) {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const getUrl = `https://api.github.com/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;
  let sha = undefined;
  const getRes = await fetch(getUrl, { headers: ghHeaders(token) });
  if (getRes.ok) {
    const existing = await getRes.json();
    sha = existing.sha;
  }

  const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/${encodedPath}`, {
    method: 'PUT',
    headers: {
      ...ghHeaders(token),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      message,
      content: encodeBase64Utf8(content),
      branch,
      ...(sha ? { sha } : {})
    })
  });

  if (!putRes.ok) {
    const err = await putRes.json().catch(() => ({}));
    throw new Error(err?.message || `寫入 ${path} 失敗 (${putRes.status})`);
  }
}

export async function pushMonthToGitHub({
  githubToken,
  githubRepo,
  githubBranch = 'main',
  yearMonth,
  monthData,
  markdownText,
  commitMessage
}) {
  if (!githubToken || !githubRepo) {
    throw new Error('尚未設定 GitHub 連線資訊');
  }

  const token = githubToken.trim();
  const repo = githubRepo.trim();
  const branch = (githubBranch || 'main').trim();
  const jsonPath = `data/diet_${yearMonth}.json`;
  const mdPath = `飲食紀錄_${yearMonth}.md`;
  const jsonContent = JSON.stringify(monthData, null, 2) + '\n';
  const msg = commitMessage || `chore(diet): sync ${yearMonth} records from PWA`;

  // Try atomic Git Data API commit first (updates both JSON and Markdown in 1 commit)
  const refRes = await fetch(`https://api.github.com/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, {
    headers: ghHeaders(token)
  });

  if (refRes.status === 404 || refRes.status === 409) {
    // Empty repo or fresh branch fallback: sequential Contents API
    await upsertFileViaContentsApi({ token, repo, branch, path: jsonPath, content: jsonContent, message: msg });
    await upsertFileViaContentsApi({ token, repo, branch, path: mdPath, content: markdownText, message: msg });
    return { mode: 'contents-fallback' };
  }

  if (!refRes.ok) {
    const err = await refRes.json().catch(() => ({}));
    throw new Error(err?.message || `取得分支失敗 (${refRes.status})`);
  }

  const refData = await refRes.json();
  const headSha = refData.object.sha;

  const commitRes = await fetch(`https://api.github.com/repos/${repo}/git/commits/${headSha}`, {
    headers: ghHeaders(token)
  });
  if (!commitRes.ok) throw new Error('讀取最新 commit 失敗');
  const headCommit = await commitRes.json();

  const createBlob = async (text) => {
    const bRes = await fetch(`https://api.github.com/repos/${repo}/git/blobs`, {
      method: 'POST',
      headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: encodeBase64Utf8(text), encoding: 'base64' })
    });
    if (!bRes.ok) throw new Error('建立 Git Blob 失敗');
    return (await bRes.json()).sha;
  };

  const [jsonBlobSha, mdBlobSha] = await Promise.all([
    createBlob(jsonContent),
    createBlob(markdownText)
  ]);

  const treeRes = await fetch(`https://api.github.com/repos/${repo}/git/trees`, {
    method: 'POST',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      base_tree: headCommit.tree.sha,
      tree: [
        { path: jsonPath, mode: '100644', type: 'blob', sha: jsonBlobSha },
        { path: mdPath, mode: '100644', type: 'blob', sha: mdBlobSha }
      ]
    })
  });
  if (!treeRes.ok) throw new Error('建立 Git Tree 失敗');
  const newTree = await treeRes.json();

  const newCommitRes = await fetch(`https://api.github.com/repos/${repo}/git/commits`, {
    method: 'POST',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: msg,
      tree: newTree.sha,
      parents: [headSha]
    })
  });
  if (!newCommitRes.ok) throw new Error('建立 Git Commit 失敗');
  const newCommit = await newCommitRes.json();

  const updateRefRes = await fetch(`https://api.github.com/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
    method: 'PATCH',
    headers: { ...ghHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ sha: newCommit.sha, force: false })
  });
  if (!updateRefRes.ok) {
    throw new Error('更新 GitHub 分支失敗（可能遠端有新提交，請先點「從雲端拉取」）');
  }
  return { mode: 'git-data', sha: newCommit.sha };
}
