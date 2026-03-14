import { Button } from "@vidbee/ui/components/ui/button";
import {
	Card,
	CardContent,
	CardHeader,
	CardTitle,
} from "@vidbee/ui/components/ui/card";
import { Input } from "@vidbee/ui/components/ui/input";
import { Progress } from "@vidbee/ui/components/ui/progress";
import { cn } from "@vidbee/ui/lib/cn";
import {
	AlertCircle,
	CheckCircle2,
	Download,
	FileText,
	ImageIcon,
	Loader2,
	Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useWebDownloadSettings } from "../../hooks/use-web-download-settings";
import { apiUrl, eventsUrl, orpcClient } from "../../lib/orpc-client";
import { readOrpcDownloadSettings } from "../../lib/orpc-download-settings";
import { AppShell } from "../layout/app-shell";

type InfographicJobStatus =
	| "pending"
	| "downloading_transcript"
	| "summarizing"
	| "generating_image"
	| "completed"
	| "error";

interface InfographicJobProgress {
	step: string;
	current: number;
	total: number;
	message: string;
}

const STEPS: {
	key: InfographicJobStatus;
	icon: typeof FileText;
	labelKey: string;
}[] = [
	{
		key: "pending",
		icon: Loader2,
		labelKey: "infographic.steps.pending",
	},
	{
		key: "downloading_transcript",
		icon: Download,
		labelKey: "infographic.steps.downloadingTranscript",
	},
	{
		key: "summarizing",
		icon: Sparkles,
		labelKey: "infographic.steps.summarizing",
	},
	{
		key: "generating_image",
		icon: ImageIcon,
		labelKey: "infographic.steps.generatingImage",
	},
];

const STEP_ORDER: InfographicJobStatus[] = [
	"pending",
	"downloading_transcript",
	"summarizing",
	"generating_image",
	"completed",
];

const getStepIndex = (status: InfographicJobStatus): number =>
	STEP_ORDER.indexOf(status);

export function InfographicPage() {
	const { t } = useTranslation();
	const [url, setUrl] = useState("");
	const [title, setTitle] = useState("");
	const [generating, setGenerating] = useState(false);
	const [jobId, setJobId] = useState<string | null>(null);
	const [status, setStatus] = useState<InfographicJobStatus | null>(null);
	const [progress, setProgress] = useState<InfographicJobProgress | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [imagePath, setImagePath] = useState<string | null>(null);
	const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const failCountRef = useRef(0);
	const { settings } = useWebDownloadSettings();

	const stopPolling = useCallback(() => {
		if (pollRef.current) {
			clearInterval(pollRef.current);
			pollRef.current = null;
		}
	}, []);

	const pollStatus = useCallback(
		async (id: string) => {
			try {
				const result = await orpcClient.infographic.status({ jobId: id });
				failCountRef.current = 0;
				setStatus(result.status);
				setProgress(result.progress);
				if (result.imagePath) {
					setImagePath(result.imagePath);
				}
				if (result.error) {
					setError(result.error);
				}
				if (
					result.status === "completed" ||
					result.status === "error"
				) {
					stopPolling();
					setGenerating(false);
				}
			} catch {
				failCountRef.current += 1;
				if (failCountRef.current >= 5) {
					stopPolling();
					setGenerating(false);
					setError("Connection to server lost");
				}
			}
		},
		[stopPolling],
	);

	const startPolling = useCallback(
		(id: string) => {
			stopPolling();
			pollRef.current = setInterval(() => {
				void pollStatus(id);
			}, 2000);
		},
		[pollStatus, stopPolling],
	);

	// SSE for real-time progress
	useEffect(() => {
		if (!jobId) {
			return;
		}

		const source = new EventSource(eventsUrl);

		const onInfographicProgress = (event: MessageEvent) => {
			try {
				const data = JSON.parse(event.data as string) as {
					jobId: string;
					status: InfographicJobStatus;
					progress: InfographicJobProgress;
					imagePath?: string;
					error?: string;
				};
				if (data.jobId !== jobId) {
					return;
				}
				setStatus(data.status);
				setProgress(data.progress);
				if (data.imagePath) {
					setImagePath(data.imagePath);
				}
				if (data.error) {
					setError(data.error);
				}
				if (
					data.status === "completed" ||
					data.status === "error"
				) {
					stopPolling();
					setGenerating(false);
				}
			} catch {
				// ignore parse errors
			}
		};

		source.addEventListener("infographic-progress", onInfographicProgress);
		source.addEventListener("error", () => {
			source.close();
		});

		return () => {
			source.removeEventListener("infographic-progress", onInfographicProgress);
			source.close();
		};
	}, [jobId, stopPolling]);

	// Cleanup polling on unmount
	useEffect(() => stopPolling, [stopPolling]);

	const handleGenerate = useCallback(async () => {
		const trimmedUrl = url.trim();
		if (!trimmedUrl) {
			toast.error(t("errors.emptyUrl"));
			return;
		}

		setGenerating(true);
		setError(null);
		setStatus("pending");
		setProgress({ step: "init", current: 0, total: 0, message: t("infographic.starting") });
		setImagePath(null);

		try {
			const result = await orpcClient.infographic.generate({
				url: trimmedUrl,
				title: title.trim() || undefined,
				settings: readOrpcDownloadSettings(),
			});
			setJobId(result.jobId);
			startPolling(result.jobId);
			toast.success(t("infographic.generationStarted"));
		} catch (err) {
			const msg =
				err instanceof Error ? err.message : t("infographic.generationFailed");
			setError(msg);
			setGenerating(false);
			toast.error(t("infographic.generationFailed"));
		}
	}, [url, title, startPolling, t]);

	const handlePaste = useCallback(async () => {
		if (!navigator.clipboard?.readText) {
			return;
		}
		try {
			const text = await navigator.clipboard.readText();
			if (text.trim()) {
				setUrl(text.trim());
			}
		} catch {
			// ignore
		}
	}, []);

	const currentStepIndex = status ? getStepIndex(status) : -1;
	const progressPercent =
		progress && progress.total > 0
			? Math.round((progress.current / progress.total) * 100)
			: 0;
	const isComplete = status === "completed";
	const isError = status === "error";

	return (
		<AppShell page="infographic">
			<div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-6">
				<div className="space-y-1">
					<h1 className="font-bold text-2xl">{t("infographic.title")}</h1>
					<p className="text-muted-foreground text-sm">
						{t("infographic.description")}
					</p>
				</div>

				{/* URL input */}
				<Card>
					<CardContent className="space-y-4 pt-6">
						<div className="space-y-2">
							<label
								className="font-medium text-sm"
								htmlFor="infographic-url"
							>
								{t("infographic.urlLabel")}
							</label>
							<div className="flex gap-2">
								<Input
									disabled={generating}
									id="infographic-url"
									onChange={(e) => setUrl(e.target.value)}
									placeholder={t("download.urlPlaceholder")}
									value={url}
								/>
								<Button
									disabled={generating}
									onClick={handlePaste}
									size="icon"
									variant="outline"
								>
									<FileText className="h-4 w-4" />
								</Button>
							</div>
						</div>

						<div className="space-y-2">
							<label
								className="font-medium text-sm"
								htmlFor="infographic-title"
							>
								{t("infographic.titleLabel")}
							</label>
							<Input
								disabled={generating}
								id="infographic-title"
								onChange={(e) => setTitle(e.target.value)}
								placeholder={t("infographic.titlePlaceholder")}
								value={title}
							/>
						</div>

						<Button
							className="w-full"
							disabled={generating || !url.trim()}
							onClick={handleGenerate}
						>
							{generating ? (
								<Loader2 className="mr-2 h-4 w-4 animate-spin" />
							) : (
								<ImageIcon className="mr-2 h-4 w-4" />
							)}
							{generating
								? t("infographic.generating")
								: t("infographic.generate")}
						</Button>
					</CardContent>
				</Card>

				{/* Progress */}
				{(status || generating) && (
					<Card>
						<CardHeader>
							<CardTitle className="flex items-center gap-2 text-base">
								{isComplete ? (
									<CheckCircle2 className="h-5 w-5 text-green-500" />
								) : isError ? (
									<AlertCircle className="h-5 w-5 text-destructive" />
								) : (
									<Loader2 className="h-5 w-5 animate-spin text-primary" />
								)}
								{isComplete
									? t("infographic.completed")
									: isError
										? t("infographic.failed")
										: t("infographic.inProgress")}
							</CardTitle>
						</CardHeader>
						<CardContent className="space-y-4">
							{/* Steps */}
							<div className="space-y-2">
								{STEPS.map((step) => {
									const stepIdx = getStepIndex(step.key);
									const isActive = step.key === status;
									const isDone = currentStepIndex > stepIdx;
									const Icon = step.icon;

									return (
										<div
											className={cn(
												"flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
												isActive &&
													"bg-primary/10 font-medium text-primary",
												isDone &&
													"text-muted-foreground",
												!isActive &&
													!isDone &&
													"text-muted-foreground/40",
											)}
											key={step.key}
										>
											{isDone ? (
												<CheckCircle2 className="h-4 w-4 shrink-0 text-green-500" />
											) : isActive ? (
												<Loader2 className="h-4 w-4 shrink-0 animate-spin" />
											) : (
												<Icon className="h-4 w-4 shrink-0" />
											)}
											<span>{t(step.labelKey)}</span>
										</div>
									);
								})}
							</div>

							{/* Progress bar */}
							{progress && progress.total > 0 && !isComplete && (
								<div className="space-y-1.5">
									<Progress value={progressPercent} />
									<p className="text-muted-foreground text-xs">
										{progress.message}
									</p>
								</div>
							)}

							{/* Error */}
							{isError && error && (
								<div className="rounded-md border border-destructive/30 bg-destructive/5 p-3">
									<p className="text-destructive text-sm">
										{error}
									</p>
								</div>
							)}

							{/* Complete - Infographic image */}
							{isComplete && imagePath && (
								<div className="space-y-3">
									<div className="rounded-md border border-green-500/30 bg-green-500/5 p-4 text-center">
										<p className="font-medium text-sm">
											{t("infographic.completedMessage")}
										</p>
									</div>
									<div className="flex justify-center">
										<img
											alt={t("infographic.title")}
											className="max-w-full rounded-md border"
											src={`${apiUrl}/images/${encodeURIComponent(imagePath)}`}
										/>
									</div>
								</div>
							)}
						</CardContent>
					</Card>
				)}
			</div>
		</AppShell>
	);
}
