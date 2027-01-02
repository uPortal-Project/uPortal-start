/* The answers of the two versions of layout.json, as far as the specs read them. */

interface Portlets {
  portlets: Record<string, string>[];
}

export interface LayoutV1 {
  user: string;
  locale: string;
  layout: {
    header: Portlets;
    folders: (Portlets & { id: string; title: string })[];
    footer: Portlets;
  };
}

export interface LayoutV43 {
  layout: {
    globals: Record<string, string>;
    navigation: { tabs: LayoutNode[] };
  };
}

export interface LayoutNode {
  ID: string;
  name: string;
  fname?: string;
  parameters?: Record<string, string>;
  content?: LayoutNode[];
}
