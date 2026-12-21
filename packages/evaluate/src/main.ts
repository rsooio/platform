import { NetworkRuntime } from './runtime.ts';

const DEMO_SOURCE = `
import pc from 'npm:picocolors@1.0.1';
import { of, map, firstValueFrom } from 'npm:rxjs@7.8.1';

export const message = pc.green('hello from npm');
export const value = await firstValueFrom(of(1, 2, 3).pipe(map((x) => x * 2)));
`;

const runtime = new NetworkRuntime();
const source = process.argv.slice(2).join(' ') || DEMO_SOURCE;
const namespace = await runtime.evaluate(source);
console.log(namespace);
console.log('import map:', runtime.importMap.imports);
