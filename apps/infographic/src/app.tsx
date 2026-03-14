import type {
	InfographicJobProgress,
	InfographicJobStatus,
} from "@vidbee/downloader-core"
import { Button } from "@vidbee/ui/components/ui/button"
import {
	Card,
	CardContent,
	CardHeader,
	CardTitle,
} from "@vidbee/ui/components/ui/card"
import { Input } from "@vidbee/ui/components/ui/input"
import { Progress } from "@vidbee/ui/components/ui/progress"
import { cn } from "@vidbee/ui/lib/cn"
import {
	AlertCircle,
	CheckCircle2,
	ClipboardPaste,
	Download,
	FileText,
	ImageIcon,
	Loader2,
	Sparkles,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { Toaster, toast } from "sonner"
import { eventsUrl, orpcClient } from "./orpc-client"

const STEPS: {
	key: InfographicJobStatus
	icon: typeof ImageIcon
	label: string
}[] = [
	{ key: "pending", icon: Loader2, label: "Initializing..." },
	{
		key: "downloading_transcript",
		icon: Download,
		label: "Downloading transcript",
	},
	{ key: "summarizing", icon: FileText, label: "Summarizing content" },
	{
		key: "generating_image",
		icon: Sparkles,
		label: "Generating infographic image",
	},
]

const STEP_ORDER: InfographicJobStatus[] = [
	"pending",
	"downloading_transcript",
	"summarizing",
	"generating_image",
	"completed",
]

const getStepIndex = (status: InfographicJobStatus): number =>
	STEP_ORDER.indexOf(status)

export function App() {
	const [url, setUrl] = useState("")
	const [title, setTitle] = useState("")
	const [generating, setGenerating] = useState(false)
	const [jobId, setJobId] = useState<string | null>(null)
	const [status, setStatus] = useState<InfographicJobStatus | null>(null)
	const [progress, setProgress] = useState<InfographicJobProgress | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [imagePath, setImagePath] = useState<string | null>(null)
	const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

	const stopPolling = useCallback(() => {
		if (pollRef.current) {
			clearInterval(pollRef.current)
			pollRef.current = null
		}
	}, [])

	const pollStatus = useCallback(
		async (id: string) => {
			try {
				const result = await orpcClient.infographic.status({ jobId: id })
				setStatus(result.status)
				setProgress(result.progress)
				if (result.imagePath) setImagePath(result.imagePath)
				if (result.error) setError(result.error)
				if (
					result.status === "completed" ||
					result.status === "error"
				) {
					stopPolling()
					setGenerating(false)
				}
			} catch {
				// retry on next poll
			}
		},
		[stopPolling],
	)

	const startPolling = useCallback(
		(id: string) => {
			stopPolling()
			pollRef.current = setInterval(() => {
				void pollStatus(id)
			}, 2000)
		},
		[pollStatus, stopPolling],
	)

	// SSE
	useEffect(() => {
		if (!jobId) return

		const source = new EventSource(eventsUrl)
		const onProgress = (event: MessageEvent) => {
			try {
				const data = JSON.parse(event.data as string) as {
					jobId: string
					status: InfographicJobStatus
					progress: InfographicJobProgress
					imagePath?: string
					error?: string
				}
				if (data.jobId !== jobId) return
				setStatus(data.status)
				setProgress(data.progress)
				if (data.imagePath) setImagePath(data.imagePath)
				if (data.error) setError(data.error)
				if (
					data.status === "completed" ||
					data.status === "error"
				) {
					stopPolling()
					setGenerating(false)
				}
			} catch {
				// ignore
			}
		}

		source.addEventListener("infographic-progress", onProgress)
		source.addEventListener("error", () => source.close())

		return () => {
			source.removeEventListener("infographic-progress", onProgress)
			source.close()
		}
	}, [jobId, stopPolling])

	useEffect(() => stopPolling, [stopPolling])

	const handleGenerate = useCallback(async () => {
		const trimmedUrl = url.trim()
		if (!trimmedUrl) {
			toast.error("Please enter a URL")
			return
		}

		setGenerating(true)
		setError(null)
		setStatus("pending")
		setProgress({
			step: "init",
			current: 0,
			total: 0,
			message: "Starting...",
		})
		setImagePath(null)

		try {
			const result = await orpcClient.infographic.generate({
				url: trimmedUrl,
				title: title.trim() || undefined,
			})
			setJobId(result.jobId)
			startPolling(result.jobId)
			toast.success("Infographic generation started")
		} catch (err) {
			const msg =
				err instanceof Error
					? err.message
					: "Failed to start infographic generation"
			setError(msg)
			setGenerating(false)
			toast.error("Failed to start infographic generation")
		}
	}, [url, title, startPolling])

	const handlePaste = useCallback(async () => {
		if (!navigator.clipboard?.readText) return
		try {
			const text = await navigator.clipboard.readText()
			if (text.trim()) setUrl(text.trim())
		} catch {
			// ignore
		}
	}, [])

	const currentStepIndex = status ? getStepIndex(status) : -1
	const progressPercent =
		progress && progress.total > 0
			? Math.round((progress.current / progress.total) * 100)
			: 0
	const isComplete = status === "completed"
	const isError = status === "error"

	return (
		<div className="flex min-h-screen flex-col bg-background text-foreground">
			<header className="border-b px-6 py-4">
				<div className="mx-auto flex max-w-2xl items-center gap-3">
					<ImageIcon className="h-6 w-6 text-primary" />
					<h1 className="font-bold text-xl">VidBee Infographic Generator</h1>
				</div>
			</header>

			<main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
				<p className="text-muted-foreground text-sm">
					Transform a YouTube transcript into a visual infographic
					using AI. Paste a video URL, and the pipeline will download
					the transcript, summarize the content, and generate an
					infographic image.
				</p>

				{/* Input */}
				<Card>
					<CardContent className="space-y-4 pt-6">
						<div className="space-y-2">
							<label
								className="font-medium text-sm"
								htmlFor="infographic-url"
							>
								YouTube URL
							</label>
							<div className="flex gap-2">
								<Input
									disabled={generating}
									id="infographic-url"
									onChange={(e) => setUrl(e.target.value)}
									onKeyDown={(e) => {
										if (e.key === "Enter" && !generating) {
											void handleGenerate()
										}
									}}
									placeholder="https://www.youtube.com/watch?v=..."
									value={url}
								/>
								<Button
									disabled={generating}
									onClick={handlePaste}
									size="icon"
									variant="outline"
								>
									<ClipboardPaste className="h-4 w-4" />
								</Button>
							</div>
						</div>

						<div className="space-y-2">
							<label
								className="font-medium text-sm"
								htmlFor="infographic-title"
							>
								Title (optional)
							</label>
							<Input
								disabled={generating}
								id="infographic-title"
								onChange={(e) => setTitle(e.target.value)}
								placeholder="Auto-detected from video"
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
							{generating ? "Generating..." : "Generate Infographic"}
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
									? "Infographic generated!"
									: isError
										? "Generation failed"
										: "Generating your infographic..."}
							</CardTitle>
						</CardHeader>
						<CardContent className="space-y-4">
							{/* Steps */}
							<div className="space-y-2">
								{STEPS.map((step) => {
									const stepIdx = getStepIndex(step.key)
									const isActive = step.key === status
									const isDone =
										currentStepIndex > stepIdx
									const Icon = step.icon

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
											<span>{step.label}</span>
										</div>
									)
								})}
							</div>

							{/* Progress bar */}
							{progress &&
								progress.total > 0 &&
								!isComplete && (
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

							{/* Complete */}
							{isComplete && imagePath && (
								<div className="rounded-md border border-green-500/30 bg-green-500/5 p-4 text-center">
									<p className="font-medium text-sm">
										Your infographic has been generated
										successfully and saved on the server.
									</p>
									<p className="mt-1 text-muted-foreground text-xs">
										{imagePath}
									</p>
								</div>
							)}
						</CardContent>
					</Card>
				)}
			</main>

			<Toaster richColors={true} />
		</div>
	)
}
