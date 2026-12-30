import { bookTools } from 'yuque-mcp/dist/tools/book.js';
import type { RegisteredTool } from 'yuque-mcp/dist/tools/define.js';
import { docTools } from 'yuque-mcp/dist/tools/doc.js';
import { noteTools } from 'yuque-mcp/dist/tools/note.js';
import { resourceTools } from 'yuque-mcp/dist/tools/resource.js';
import { searchTools } from 'yuque-mcp/dist/tools/search.js';
import { tocTools } from 'yuque-mcp/dist/tools/toc.js';
import { userTools } from 'yuque-mcp/dist/tools/user.js';
import { zodToJsonSchema } from 'zod-to-json-schema';

/**
 * The yuque-mcp tools, called in-process (no MCP server or transport).
 * yuque-mcp is pinned to an exact version because these are dist-internal paths.
 */
const TOOLS: Record<string, RegisteredTool> = {
  ...userTools,
  ...searchTools,
  ...bookTools,
  ...docTools,
  ...tocTools,
  ...noteTools,
  ...resourceTools,
};

/** `yuque_get_doc` -> `get-doc` */
function toCliName(mcpName: string): string {
  return mcpName.replace(/^yuque_/, '').replaceAll('_', '-');
}

export function listTools(): Array<{ name: string; description: string }> {
  return Object.entries(TOOLS).map(([name, tool]) => ({
    name: toCliName(name),
    description: tool.description,
  }));
}

export function toolSchema(tool: RegisteredTool): { description: string; arguments: unknown } {
  type Schema = Parameters<typeof zodToJsonSchema>[0];
  return {
    description: tool.description,
    arguments: zodToJsonSchema(tool.inputSchema as Schema),
  };
}

/** Accepts `get-doc`, `get_doc`, and the original `yuque_get_doc`. */
export function findTool(name: string): RegisteredTool | undefined {
  const key = `yuque_${name.replaceAll('-', '_').replace(/^yuque_/, '')}`;
  return Object.hasOwn(TOOLS, key) ? TOOLS[key] : undefined;
}
