// Projects the user took off the list. They stay on this Mac and can be listed again.
const KEY = 'cutline.hidden-projects';

export function parseHidden(raw: string | null): string[] {
  try {
    const found = JSON.parse(raw ?? '[]');
    return Array.isArray(found) ? found.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
export const hiddenProjects = () => parseHidden(localStorage.getItem(KEY));
export function hideProject(id: string, hide: boolean) {
  const rest = hiddenProjects().filter((other) => other !== id);
  const next = hide ? [...rest, id] : rest;
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}
