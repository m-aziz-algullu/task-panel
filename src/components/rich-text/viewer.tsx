"use client";

import type { JSONContent } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { richTextExtensions } from "@/lib/rich-text/extensions";

/** A description to read, not to edit; links open with a plain click. */
export function RichTextViewer({ content }: { content: JSONContent }) {
  // Every refresh of the page brings a new object; only a real change rebuilds the view.
  const source = JSON.stringify(content);
  const editor = useEditor(
    {
      // Rendered on the client only; avoids a server/client markup mismatch.
      immediatelyRender: false,
      editable: false,
      extensions: richTextExtensions(),
      content: JSON.parse(source) as JSONContent,
      editorProps: { attributes: { class: "rich-text rich-text-view" } },
    },
    [source],
  );
  return <EditorContent editor={editor} />;
}
