export interface CompiledModule {
  name: string;
  code: string;
  error?: string;
}

export interface PageData extends CompiledModule {
  config: {
    route: string;
    title?: string;
  };
}

export interface BootstrapData {
  app: { name: string };
  pages: PageData[];
  modules: CompiledModule[];
}
