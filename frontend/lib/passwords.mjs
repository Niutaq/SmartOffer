import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const dummy = '00000000000000000000000000000000:0000000000000000000000000000000000000000000000000000000000000000';

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 32, options)).toString('hex')}`;
}

export async function verifyPassword(password, hash) {
  const valid = typeof hash === 'string' && /^[a-f0-9]{32}:[a-f0-9]{64}$/.test(hash);
  const [salt, expected] = (valid ? hash : dummy).split(':');
  const digest = await derive(password, Buffer.from(salt, 'hex'), 32, options);
  return timingSafeEqual(digest, Buffer.from(expected, 'hex')) && valid;
}
