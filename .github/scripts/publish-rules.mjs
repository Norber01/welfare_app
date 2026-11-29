// Publishes firestore.rules straight to the Firebase Rules API using the deploy key.
// (The firebase CLI first checks enabled Google services, which the default key may not be allowed to do.)
import { readFileSync } from 'node:fs';
import { GoogleAuth } from 'google-auth-library';

const creds = JSON.parse(process.env.SA);
const project = creds.project_id;
const auth = new GoogleAuth({ credentials: creds, scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
const client = await auth.getClient();
const api = 'https://firebaserules.googleapis.com/v1';
const source = readFileSync('firestore.rules', 'utf8');

const ruleset = await client.request({
  url: `${api}/projects/${project}/rulesets`, method: 'POST',
  data: { source: { files: [{ name: 'firestore.rules', content: source }] } },
});
console.log('Created ruleset', ruleset.data.name);

const release = `projects/${project}/releases/cloud.firestore`;
try {
  await client.request({ url: `${api}/${release}`, method: 'PATCH', data: { release: { name: release, rulesetName: ruleset.data.name } } });
} catch (e) {
  if (e.response?.status !== 404) throw e;
  await client.request({ url: `${api}/projects/${project}/releases`, method: 'POST', data: { name: release, rulesetName: ruleset.data.name } });
}
console.log('Firestore security rules published.');
