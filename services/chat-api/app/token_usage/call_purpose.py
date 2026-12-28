"""Bounded, local-only metadata for one provider stream. Never retain tool inputs."""
import re

_KNOWN = frozenset("""
skillhub_install knowledge_search knowledge_browse knowledge_read_document document_review_source
document_annotate document_parse document_extract_resources pdf_retain_pages image_extract_facts
web_collect external_search progressive_research compute_metrics table_generate presentation_create
artifact_export content_production generate_images generate_video document_transform table_fill browser_task run_script
run_code cua apply_patch present bash pwsh read_file write_file
""".split())


class CallPurpose:
    def __init__(self):
        self.tools = {}
        self.text = ""

    def observe(self, chunk):
        content = getattr(chunk, "content", None)
        if isinstance(content, str) and len(self.text) < 160:
            self.text += content[:160 - len(self.text)]
        for tool in getattr(chunk, "tool_calls", None) or ():
            if not isinstance(tool, dict):
                continue
            function = tool.get("function")
            name = tool.get("name") or (function.get("name") if isinstance(function, dict) else None)
            key = str(tool.get("index", 0))
            if isinstance(name, str) and name:
                self.tools[key] = name if name in _KNOWN else "tool"
            elif tool.get("id"):
                self.tools.setdefault(key, "tool")

    def fields(self, ephemeral, status):
        if status != "completed":
            return {}
        names = list(dict.fromkeys(self.tools.values()))
        if not names:
            return {"call_kind": "text"} if self.text.strip() else {}
        fields = {"call_kind": "tools", "call_tools": names}
        # Only the normal text channel preceding a tool request, never reasoning
        # deltas, model-only memory, parameters, code blocks or resource links.
        if not ephemeral:
            text = " ".join(self.text.split())
            if text and not re.search(r"[`{}<>]|://|(?:data|sandbox):", text, re.I):
                fields["call_caption"] = text[:120] + ("…" if len(text) > 120 else "")
        return fields
