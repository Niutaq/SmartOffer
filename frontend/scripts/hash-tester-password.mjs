import { hashPassword } from '../lib/passwords.mjs';

try {
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > 512) throw new Error();
    chunks.push(chunk);
  }
  const password = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)).replace(/\r?\n$/, '');
  if (password.length < 16 || password.length > 128 || /[\r\n]/.test(password)) throw new Error();
  console.log(await hashPassword(password));
} catch {
  console.error('Supply one password of 16–128 characters on standard input.');
  process.exitCode = 1;
}
