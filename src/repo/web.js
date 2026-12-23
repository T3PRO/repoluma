// Web links to a repository, commit or file on GitHub, GitLab, Bitbucket or Codeberg. Pure; shared with the renderer.
function webUrl(remote, { sha, path: file, ref } = {}) {
  if (!remote) return null;
  const m = /^(?:https?:\/\/|ssh:\/\/)?(?:[^@/]+@)?(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)[:/](.+?)(?:\.git)?\/?$/i.exec(remote);
  if (!m) return null;
  const base = `https://${m[1].toLowerCase()}/${m[2]}`;
  const lab = /gitlab/i.test(m[1]) ? '/-' : '';
  if (sha && !file) return `${base}${lab}/commit/${sha}`;
  if (file) return `${base}${lab}/blob/${ref || sha || 'HEAD'}/${file.split('/').map(encodeURIComponent).join('/')}`;
  return base;
}

module.exports = { webUrl };
