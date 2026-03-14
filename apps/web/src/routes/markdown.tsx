import { createFileRoute } from "@tanstack/react-router";
import { MarkdownPage } from "../components/pages/markdown-page";

export const Route = createFileRoute("/markdown")({
	component: MarkdownPage,
});
