// Checks an update's signature against the public key the app is built with, and the version that
// was signed with it:  node scripts/verify-update.mjs <tauri.conf.json> <archive> <version>
// Without a configured key there is nothing to check against, which it says.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [config, archive, version] = process.argv.slice(2);
const fail = (why) => {
  console.error(why);
  process.exit(1);
};
// The key and the signature are minisign files, written as base64 once more.
const lines = (text) => Buffer.from(text, 'base64').toString().split('\n');
const bytes = (line) => Buffer.from(line ?? '', 'base64');

const pubkey = JSON.parse(readFileSync(config, 'utf8')).plugins?.updater?.pubkey;
if (!pubkey) {
  console.log('No public key is configured, so the signature was not checked against one.');
  process.exit(0);
}
const key = bytes(lines(pubkey)[1]);
const [, signed, comment, whole] = lines(readFileSync(`${archive}.sig`, 'utf8').trim());
const signature = bytes(signed);
const trusted = comment?.replace(/^trusted comment: /, '') ?? '';
if (key.length !== 42 || signature.length !== 74) fail('The key or the signature is not one.');
if (!key.subarray(2, 10).equals(signature.subarray(2, 10)))
  fail('This was signed with another key than the one the app is built with.');
const publicKey = createPublicKey({
  format: 'jwk',
  key: { kty: 'OKP', crv: 'Ed25519', x: key.subarray(10).toString('base64url') },
});
const data = readFileSync(archive);
// `ED` signs a digest of the file, `Ed` the file itself.
const message =
  signature.subarray(0, 2).toString() === 'ED'
    ? createHash('blake2b512').update(data).digest()
    : data;
const rest = signature.subarray(10);
if (!verify(null, message, publicKey, rest)) fail('The signature does not fit the file.');
if (!verify(null, Buffer.concat([rest, Buffer.from(trusted)]), publicKey, bytes(whole)))
  fail('The comment of the signature was changed.');
if (!trusted.split('\t').includes(`version:${version}`))
  fail(`The signature was not made for version ${version}.`);
