import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { ContractRouterClient } from "@orpc/contract";
import type { downloaderContract } from "@vidbee/downloader-core";

const configuredApiUrl = (
	import.meta.env.VITE_API_URL as string | undefined
)?.trim();
const normalizedApiUrl = configuredApiUrl
	? configuredApiUrl.replace(/\/+$/, "")
	: "";
const defaultOrigin =
	typeof window === "undefined"
		? "http://localhost:3100"
		: window.location.origin;
export const apiUrl = normalizedApiUrl || defaultOrigin;

export const eventsUrl = `${apiUrl}/events`;

export const orpcClient: ContractRouterClient<typeof downloaderContract> =
	createORPCClient(
		new RPCLink({
			url: `${apiUrl}/rpc`,
		}),
	);
