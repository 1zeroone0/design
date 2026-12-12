import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const source = ['../dist/tokens.swift','../tests/swift-ledger.swift']
  .map(path=>readFileSync(new URL(path,import.meta.url),'utf8')).join('\n');
const child=spawnSync('swift',['-'],{stdio:['pipe','inherit','inherit'],input:source});
if (child.error) throw child.error;
process.exitCode=child.status ?? 1;
