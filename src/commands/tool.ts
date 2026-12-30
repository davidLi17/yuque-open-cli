import { readFileSync } from 'node:fs';
import type { Command } from 'commander';
import { MISSING_TOKEN_MESSAGE, resolveHost, resolveTimeoutMs, resolveToken } from '../config.js';
import { AuthError, UsageError, YuqueError } from '../errors.js';
import {
  assertBodyPreserved,
  prepareMetadataOnlyUpdate,
  type GuardableDoc,
} from '../client/doc-guard.js';
import { printJson, printTable } from '../output.js';

interface ToolOptions {
  argsFile?: string;
  bodyFile?: string;
  schema?: boolean;
  token?: string;
  host?: string;
  timeout?: string;
  json?: boolean;
}

function readInput(path: string, flag: string): string {
  try {
    return readFileSync(path === '-' ? 0 : path, 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new UsageError(`cannot read ${flag} ${path}: ${reason}`);
  }
}

function resolveArgs(inline: string | undefined, opts: ToolOptions): Record<string, unknown> {
  if (inline !== undefined && opts.argsFile !== undefined) {
    throw new UsageError('[args] and --args-file are mutually exclusive');
  }
  if (opts.argsFile === '-' && opts.bodyFile === '-') {
    throw new UsageError('only one of --args-file and --body-file can read stdin');
  }
  const raw = opts.argsFile === undefined ? inline : readInput(opts.argsFile, '--args-file');
  let args: unknown;
  try {
    args = JSON.parse(raw ?? '{}');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new UsageError(`tool arguments must be a JSON object: ${reason}`);
  }
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    throw new UsageError('tool arguments must be a JSON object');
  }
  const result = { ...(args as Record<string, unknown>) };
  if (opts.bodyFile !== undefined) {
    if (result.body !== undefined) {
      throw new UsageError('"body" and --body-file are mutually exclusive');
    }
    result.body = readInput(opts.bodyFile, '--body-file');
  }
  // update-toc wants a JSON string; accept a plain object to avoid nested quoting.
  if (typeof result.toc_data === 'object' && result.toc_data !== null) {
    result.toc_data = JSON.stringify(result.toc_data);
  }
  return result;
}

/** Map errors from the yuque-mcp package onto this CLI's exit-code contract. */
function toCliError(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  if (error.name === 'ZodError') {
    const { issues } = error as Error & {
      issues: Array<{ path: Array<string | number>; message: string }>;
    };
    const details = issues.map((issue) => `${issue.path.join('.') || 'args'}: ${issue.message}`);
    return new UsageError(`invalid tool arguments — ${details.join('; ')}`);
  }
  if (error.name === 'YuqueError') {
    return new YuqueError(error.message, (error as YuqueError).statusCode, error);
  }
  return error;
}

export function registerToolCommands(program: Command): void {
  const cmd = program
    .command('tool')
    .description('Call a yuque-mcp tool directly, without an MCP server (no name: list tools)')
    .argument('[name]', 'tool name, e.g. get-doc')
    .argument('[args]', 'tool arguments as a JSON object')
    .option('--args-file <path>', 'read the JSON arguments from a file (- for stdin)')
    .option('--body-file <path>', 'read the "body" argument from a file (- for stdin)')
    .option('--schema', 'print the JSON schema of the tool arguments and exit');

  cmd.action(async (name: string | undefined, inline: string | undefined) => {
    const opts = cmd.optsWithGlobals<ToolOptions>();
    // Loaded on demand so other commands do not pay for the yuque-mcp import.
    const { findTool, listTools, toolSchema } = await import('../mcp-tools.js');
    if (name === undefined) {
      const tools = listTools();
      if (opts.json) {
        printJson(tools);
        return;
      }
      printTable(tools, [
        { key: 'name', header: 'NAME' },
        {
          key: 'description',
          header: 'DESCRIPTION',
          format: (tool) => tool.description.split(/\. |: /)[0].slice(0, 90),
        },
      ]);
      return;
    }

    const tool = findTool(name);
    if (!tool) throw new UsageError(`unknown tool "${name}" — run \`yuque tool\` to list them`);
    if (opts.schema) {
      printJson(toolSchema(tool));
      return;
    }

    const args = resolveArgs(inline, opts);
    const token = resolveToken(opts.token);
    if (!token) throw new AuthError(MISSING_TOKEN_MESSAGE);
    const timeoutMs = resolveTimeoutMs(opts.timeout);
    const { YuqueClient } = await import('yuque-mcp/dist/services/yuque-client.js');
    const client = new YuqueClient(token, `${resolveHost(opts.host)}/api/v2`);
    // The client hardcodes its timeout and keeps the axios instance private.
    const { client: http } = client as unknown as { client: { defaults: { timeout: number } } };
    http.defaults.timeout = timeoutMs;

    try {
      const isMetadataOnlyUpdateDoc =
        (name === 'update-doc' || name === 'update_doc' || name === 'yuque_update_doc') &&
        args.body === undefined &&
        (args.title !== undefined || args.slug !== undefined || args.public !== undefined);

      if (isMetadataOnlyUpdateDoc) {
        const repoId = args.repo_id as string | number;
        const docId = args.doc_id as string | number;
        if (repoId === undefined || docId === undefined) {
          throw new UsageError('update-doc requires "repo_id" and "doc_id"');
        }
        const label = `${String(repoId)}/${String(docId)}`;
        const clientWithDoc = client as unknown as {
          getDoc(repo: string | number, doc: string | number): Promise<GuardableDoc>;
          updateDoc(
            repo: string | number,
            doc: string | number,
            data: Record<string, unknown>
          ): Promise<GuardableDoc>;
        };
        const current = await clientWithDoc.getDoc(repoId, docId);
        const preserved = prepareMetadataOnlyUpdate(current, label);
        const writePayload: Record<string, unknown> = {
          ...(args.title !== undefined && { title: args.title }),
          ...(args.slug !== undefined && { slug: args.slug }),
          ...(args.public !== undefined && { public: args.public }),
          body: preserved.body,
          format: preserved.format,
        };
        const updated = await clientWithDoc.updateDoc(repoId, docId, writePayload);
        const verifyId = (args.slug as string | undefined) ?? docId;
        const verified = await clientWithDoc.getDoc(repoId, verifyId);
        assertBodyPreserved(verified, preserved, label);
        process.stdout.write(`${JSON.stringify(updated, null, 2)}\n`);
        return;
      }

      const { content } = await tool.run(client, args);
      const [payload, ...warnings] = content.map((item) => item.text);
      process.stdout.write(`${payload}\n`);
      // Extra blocks are warnings; stderr keeps stdout valid JSON.
      for (const warning of warnings) process.stderr.write(`yuque: ${warning}\n`);
    } catch (error) {
      throw toCliError(error);
    }
  });
}
