import crypto from 'node:crypto';

const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
export const prRefs = (repo, number) => `refs/loupe/pr/${digest(repo.toLowerCase())}/${number}`;
export const workspaceId = (w) => w.kind === 'local' ? 'local-' + digest(w.root)
  : `pr-${digest(`${w.owner}/${w.repo}`.toLowerCase())}-${w.number}`;
