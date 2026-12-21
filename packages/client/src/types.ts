export interface CodeObject {
  name: string;
  code: string;
  error?: string;
}

export interface PageData {
  id: string;
  name: string;
  route: string;
  title?: string;
  entry: string;
}

export interface BootstrapData {
  app: { key: string; title?: string };
  frontend: { key: string; title?: string };
  snapshot: string;
  workingRoot: string;
  evalContext: { user?: string | null; tenant?: string | null };
  pages: PageData[];
  bootstrapHash: string;
  objects: Record<string, CodeObject>;
  graph: Record<string, Record<string, string>>;
}
