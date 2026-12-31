// Deliberately in renderer memory only: no durable permission, no API key,
// no unrestricted system access. Grants are limited to the exact project
// and cloud model explicitly authorized in the send dialog.
const cloudGrants = new Set<string>();
let revision = 0;
export const cloudConsentRevision = () => revision;
const key = (project: string, model: string) => JSON.stringify([project, model]);
export function hasCloudGrant(project: string, model: string) {
  return Boolean(project && model && cloudGrants.has(key(project, model)));
}
export function grantCloudForProject(project: string, model: string) {
  if (project && model) cloudGrants.add(key(project, model));
}
export function revokeCloudGrants() {
  cloudGrants.clear();
  revision++;
}
