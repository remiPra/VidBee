import { createFileRoute } from "@tanstack/react-router";
import { InfographicPage } from "../components/pages/infographic-page";

export const Route = createFileRoute("/infographic")({
	component: InfographicPage,
});
