export interface CardMeta {
  title?: string;
  sessionName?: string;
  workerLabel?: string;
  model?: string;
  workspace?: string;
}

export interface RenderedCardImage {
  base64: string;
  mimeType: string;
  width: number;
  height: number;
}

export function findChromeBinary(): string;

export function renderCardMarkdownBody(markdown: string): string;

export function buildCardHtml(markdown: string, meta?: CardMeta): string;

export function renderMarkdownToCards(
  markdown: string,
  meta?: CardMeta,
  opts?: { chromeBin?: string; timeoutMs?: number },
): Promise<{ images: RenderedCardImage[]; totalHeight: number; truncated: boolean }>;
