interface LocalizedPromptFields {
  title: string;
  content: string;
  titleRu?: string | null;
  contentRu?: string | null;
}

export function getLocalizedPromptTitle<T extends Pick<LocalizedPromptFields, "title" | "titleRu">>(prompt: T): string {
  return prompt.titleRu?.trim() || prompt.title;
}

export function getLocalizedPromptContent<T extends Pick<LocalizedPromptFields, "content" | "contentRu">>(prompt: T): string {
  return prompt.contentRu?.trim() || prompt.content;
}
