export interface CompiledModule {
  name: string;
  code: string;
  error?: string;
}

export interface PageData {
  id: string;
  config: {
    route: string;
    title?: string;
  };
  code: string;
  error?: string;
}

export interface BootstrapData {
  app: { name: string; title?: string };
  frontend?: { key: string; title?: string };
  pages: PageData[];
  modules: CompiledModule[];
}
