// Deliberately in renderer memory only: no durable permission, no API key,
// no unrestricted system access. Grants are limited to the exact project
// and cloud model explicitly authorized in the send dialog.
const cloudGrants = new Set<string>();
let revision = 0;
export const cloudConsentRevision = () => revision;
const key = (project: string, model: string, provider: string) =>
  JSON.stringify([provider, project, model]);
export function hasCloudGrant(project: string, model: string, provider = "sensenova") {
  return Boolean(project && model && cloudGrants.has(key(project, model, provider)));
}
export function grantCloudForProject(project: string, model: string, provider = "sensenova") {
  if (project && model) cloudGrants.add(key(project, model, provider));
}
export function revokeCloudGrants(provider?: string) {
  if (provider) {
    for (const grant of cloudGrants)
      if (JSON.parse(grant)[0] === provider) cloudGrants.delete(grant);
  } else cloudGrants.clear();
  revision++;
}
