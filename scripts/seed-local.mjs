import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { hashPassword } from '../worker/lib/crypto.js';

function loadDevVars() {
  const varsPath = resolve(process.cwd(), '.dev.vars');
  if (!existsSync(varsPath)) return {};
  const lines = readFileSync(varsPath, 'utf8').split(/\r?\n/);
  const result = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    result[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return result;
}

function getVar(fileVars, key) {
  return process.env[key] || fileVars[key] || '';
}

function sqlEscape(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function main() {
  const fileVars = loadDevVars();
  const accounts = [
    {
      id: '11111111-1111-4111-8111-111111111101',
      email: (getVar(fileVars, 'SEED_FARMER_A_EMAIL') || 'ravi.farmer@fasalproof.demo').toLowerCase(),
      name: getVar(fileVars, 'SEED_FARMER_A_NAME') || 'Ravi Deshmukh',
      role: 'farmer',
      password: getVar(fileVars, 'SEED_FARMER_A_PASSWORD')
    },
    {
      id: '11111111-1111-4111-8111-111111111102',
      email: (getVar(fileVars, 'SEED_FARMER_B_EMAIL') || 'meena.farmer@fasalproof.demo').toLowerCase(),
      name: getVar(fileVars, 'SEED_FARMER_B_NAME') || 'Meena Kulkarni',
      role: 'farmer',
      password: getVar(fileVars, 'SEED_FARMER_B_PASSWORD')
    },
    {
      id: '11111111-1111-4111-8111-111111111199',
      email: (getVar(fileVars, 'SEED_OFFICER_EMAIL') || 'anita.officer@fasalproof.demo').toLowerCase(),
      name: getVar(fileVars, 'SEED_OFFICER_NAME') || 'Anita Verma',
      role: 'officer',
      password: getVar(fileVars, 'SEED_OFFICER_PASSWORD')
    }
  ];

  for (const acct of accounts) {
    if (!acct.password || acct.password.includes('replace-with')) {
      console.error(
        `Missing password for ${acct.email}. Copy .dev.vars.example to .dev.vars and set local dev passwords.`
      );
      process.exit(1);
    }
  }

  const now = new Date().toISOString();
  const statements = [];
  for (const acct of accounts) {
    const pwHash = await hashPassword(acct.password);
    statements.push(
      `INSERT INTO users (id, email, name, role, password_hash, created_at)
       VALUES (${sqlEscape(acct.id)}, ${sqlEscape(acct.email)}, ${sqlEscape(acct.name)}, ${sqlEscape(acct.role)}, ${sqlEscape(pwHash)}, ${sqlEscape(now)})
       ON CONFLICT(email) DO UPDATE SET name=excluded.name, role=excluded.role, password_hash=excluded.password_hash;`
    );
  }

  const tempSql = resolve(process.cwd(), '.wrangler/seed-local.tmp.sql');
  writeFileSync(tempSql, statements.join('\n'), 'utf8');
  try {
    const wranglerCli = resolve(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
    execFileSync(
      process.execPath,
      [wranglerCli, 'd1', 'execute', 'fasalproof-db', '--local', '--file', '.wrangler/seed-local.tmp.sql'],
      { stdio: 'inherit' }
    );
    console.log('Seeded 2 demo farmers and 1 demo officer into local D1.');
  } finally {
    if (existsSync(tempSql)) unlinkSync(tempSql);
  }
}

main();
