import { createFileRoute } from "@tanstack/react-router";
import { BookPage } from "../components/pages/book-page";

export const Route = createFileRoute("/book")({
	component: BookPage,
});
