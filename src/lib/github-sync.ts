import { ProjectFileItem } from '@/lib/coding-agent/project-files';

export interface GitHubUserProfile {
  login: string;
  name: string | null;
  avatar_url: string;
  html_url: string;
  public_repos?: number;
}

export interface GitHubRepoSummary {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  html_url: string;
  default_branch: string;
  updated_at: string;
}

const GITHUB_API_BASE = 'https://api.github.com';

function buildGitHubHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decodeBase64ToUtf8(base64: string): string {
  const cleaned = base64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export async function verifyGitHubToken(
  token: string
): Promise<GitHubUserProfile> {
  const res = await fetch(`${GITHUB_API_BASE}/user`, {
    method: 'GET',
    headers: buildGitHubHeaders(token),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new Error(
      errBody.message ||
        `GitHub authentication failed (HTTP ${res.status}). Check that your token is valid and has 'repo' scope.`
    );
  }

  const data = (await res.json()) as GitHubUserProfile;
  return {
    login: data.login,
    name: data.name,
    avatar_url: data.avatar_url,
    html_url: data.html_url,
    public_repos: data.public_repos,
  };
}

export async function listUserGitHubRepos(
  token: string
): Promise<GitHubRepoSummary[]> {
  const res = await fetch(
    `${GITHUB_API_BASE}/user/repos?sort=updated&per_page=30&affiliation=owner,collaborator`,
    {
      method: 'GET',
      headers: buildGitHubHeaders(token),
    }
  );

  if (!res.ok) {
    return [];
  }

  const list = (await res.json()) as GitHubRepoSummary[];
  return Array.isArray(list) ? list : [];
}

export async function pushFilesToGitHubRepo(params: {
  token: string;
  fullName: string;
  branch?: string;
  commitMessage?: string;
  files: ProjectFileItem[];
}): Promise<{ htmlUrl: string; pushedCount: number; branch: string }> {
  const {
    token,
    fullName,
    branch = 'main',
    commitMessage = 'Sync workspace files from Pebble Studio',
    files,
  } = params;

  const filesToPush: ProjectFileItem[] =
    files.length > 0
      ? files
      : [
          {
            path: 'README.md',
            content: `# ${fullName}\n\nSynced from Pebble Studio.\n`,
          },
        ];

  let pushedCount = 0;

  for (const file of filesToPush) {
    const safePath = file.path.replace(/^\/+/, '');
    if (!safePath) continue;

    const encodedPath = safePath
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');

    let existingSha: string | undefined;
    const getRes = await fetch(
      `${GITHUB_API_BASE}/repos/${fullName}/contents/${encodedPath}?ref=${encodeURIComponent(
        branch
      )}`,
      {
        method: 'GET',
        headers: buildGitHubHeaders(token),
      }
    );

    if (getRes.ok) {
      const existingData = (await getRes.json()) as { sha?: string };
      if (existingData.sha) {
        existingSha = existingData.sha;
      }
    }

    const putBody: Record<string, unknown> = {
      message: `${commitMessage} (${safePath})`,
      content: encodeUtf8ToBase64(file.content),
      branch,
    };
    if (existingSha) {
      putBody.sha = existingSha;
    }

    const putRes = await fetch(
      `${GITHUB_API_BASE}/repos/${fullName}/contents/${encodedPath}`,
      {
        method: 'PUT',
        headers: {
          ...buildGitHubHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(putBody),
      }
    );

    if (!putRes.ok) {
      const errJson = (await putRes.json().catch(() => ({}))) as {
        message?: string;
      };
      throw new Error(
        errJson.message ||
          `Failed to push ${safePath} to ${fullName} (HTTP ${putRes.status}).`
      );
    }

    pushedCount += 1;
  }

  return {
    htmlUrl: `https://github.com/${fullName}`,
    pushedCount,
    branch,
  };
}

export async function createAndPushGitHubRepo(params: {
  token: string;
  ownerLogin: string;
  repoName: string;
  isPrivate: boolean;
  description?: string;
  files: ProjectFileItem[];
}): Promise<{
  fullName: string;
  htmlUrl: string;
  pushedCount: number;
  defaultBranch: string;
}> {
  const {
    token,
    ownerLogin,
    repoName,
    isPrivate,
    description = 'Created & synced with Pebble Studio',
    files,
  } = params;

  const cleanName = repoName
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/-+/g, '-');

  if (!cleanName) {
    throw new Error('Please enter a valid GitHub repository name.');
  }

  let fullName = `${ownerLogin}/${cleanName}`;
  let defaultBranch = 'main';

  const createRes = await fetch(`${GITHUB_API_BASE}/user/repos`, {
    method: 'POST',
    headers: {
      ...buildGitHubHeaders(token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: cleanName,
      description,
      private: isPrivate,
      auto_init: true,
    }),
  });

  if (createRes.ok) {
    const createdRepo = (await createRes.json()) as GitHubRepoSummary;
    fullName = createdRepo.full_name;
    defaultBranch = createdRepo.default_branch || 'main';
  } else if (createRes.status === 422) {
    const existingRes = await fetch(
      `${GITHUB_API_BASE}/repos/${ownerLogin}/${cleanName}`,
      {
        method: 'GET',
        headers: buildGitHubHeaders(token),
      }
    );
    if (!existingRes.ok) {
      const errJson = (await existingRes.json().catch(() => ({}))) as {
        message?: string;
      };
      throw new Error(
        errJson.message || `Repository ${cleanName} could not be created.`
      );
    }
    const existingRepo = (await existingRes.json()) as GitHubRepoSummary;
    fullName = existingRepo.full_name;
    defaultBranch = existingRepo.default_branch || 'main';
  } else {
    const errJson = (await createRes.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new Error(
      errJson.message ||
        `Failed to create repository ${cleanName} (HTTP ${createRes.status}).`
    );
  }

  const pushResult = await pushFilesToGitHubRepo({
    token,
    fullName,
    branch: defaultBranch,
    commitMessage: 'Initial sync from Pebble Studio',
    files,
  });

  return {
    fullName,
    htmlUrl: pushResult.htmlUrl,
    pushedCount: pushResult.pushedCount,
    defaultBranch,
  };
}

const IMPORTABLE_TEXT_EXTENSIONS =
  /\.(html?|css|scss|js|jsx|ts|tsx|json|md|txt|svg|yml|yaml|toml|py|sh|sql|xml)$/i;

export async function pullFilesFromGitHubRepo(params: {
  token?: string;
  fullName: string;
  branch?: string;
}): Promise<{
  files: ProjectFileItem[];
  fullName: string;
  branch: string;
}> {
  const { token, fullName } = params;
  const cleanFullName = fullName
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  if (!cleanFullName.includes('/')) {
    throw new Error(
      'Enter repository as "owner/repo" (for example: octocat/Hello-World).'
    );
  }

  const repoRes = await fetch(`${GITHUB_API_BASE}/repos/${cleanFullName}`, {
    method: 'GET',
    headers: buildGitHubHeaders(token),
  });

  if (!repoRes.ok) {
    const errJson = (await repoRes.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new Error(
      errJson.message ||
        `Could not access repository ${cleanFullName} (HTTP ${repoRes.status}).`
    );
  }

  const repoMeta = (await repoRes.json()) as GitHubRepoSummary;
  const targetBranch = params.branch?.trim() || repoMeta.default_branch || 'main';

  const treeRes = await fetch(
    `${GITHUB_API_BASE}/repos/${cleanFullName}/git/trees/${encodeURIComponent(
      targetBranch
    )}?recursive=1`,
    {
      method: 'GET',
      headers: buildGitHubHeaders(token),
    }
  );

  if (!treeRes.ok) {
    throw new Error(
      `Could not read file tree for ${cleanFullName}@${targetBranch} (HTTP ${treeRes.status}).`
    );
  }

  const treeData = (await treeRes.json()) as {
    tree?: { path: string; type: string; size?: number; sha: string }[];
  };

  const blobs = (treeData.tree || [])
    .filter(
      (node) =>
        node.type === 'blob' &&
        (node.size ?? 0) <= 250_000 &&
        !node.path.startsWith('node_modules/') &&
        !node.path.startsWith('.git/') &&
        !node.path.startsWith('dist/') &&
        (IMPORTABLE_TEXT_EXTENSIONS.test(node.path) ||
          node.path === 'Dockerfile' ||
          node.path === '.gitignore')
    )
    .slice(0, 25);

  if (blobs.length === 0) {
    throw new Error(
      `No importable source files found in ${cleanFullName}@${targetBranch}.`
    );
  }

  const importedFiles: ProjectFileItem[] = [];

  for (const blob of blobs) {
    const blobRes = await fetch(
      `${GITHUB_API_BASE}/repos/${cleanFullName}/git/blobs/${blob.sha}`,
      {
        method: 'GET',
        headers: buildGitHubHeaders(token),
      }
    );
    if (!blobRes.ok) continue;

    const blobJson = (await blobRes.json()) as {
      content?: string;
      encoding?: string;
    };
    if (blobJson.encoding === 'base64' && typeof blobJson.content === 'string') {
      try {
        const decoded = decodeBase64ToUtf8(blobJson.content);
        importedFiles.push({
          path: blob.path,
          content: decoded,
        });
      } catch {
        // skip binary or undecodable file
      }
    }
  }

  if (importedFiles.length === 0) {
    throw new Error(`Could not decode text files from ${cleanFullName}.`);
  }

  return {
    files: importedFiles,
    fullName: cleanFullName,
    branch: targetBranch,
  };
}
