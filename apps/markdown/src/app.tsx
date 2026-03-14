import type {
	MarkdownJobProgress,
	MarkdownJobStatus,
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
	Copy,
	Download,
	FileText,
	Loader2,
	Sparkles,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { Toaster, toast } from "sonner"
import { eventsUrl, orpcClient } from "./orpc-client"

const STEPS: {
	key: MarkdownJobStatus
	icon: typeof FileText
	label: string
}[] = [
	{ key: "pending", icon: Loader2, label: "Initializing..." },
	{
		key: "downloading_transcript",
		icon: Download,
		label: "Downloading transcript",
	},
	{ key: "generating", icon: Sparkles, label: "Generating markdown" },
]

const STEP_ORDER: MarkdownJobStatus[] = [
	"pending",
	"downloading_transcript",
	"generating",
	"completed",
]

const getStepIndex = (status: MarkdownJobStatus): number =>
	STEP_ORDER.indexOf(status)

export function App() {
	const [url, setUrl] = useState("")
	const [title, setTitle] = useState("")
	const [generating, setGenerating] = useState(false)
	const [jobId, setJobId] = useState<string | null>(null)
	const [status, setStatus] = useState<MarkdownJobStatus | null>(null)
	const [progress, setProgress] = useState<MarkdownJobProgress | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [markdownContent, setMarkdownContent] = useState<string | null>(null)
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
				const result = await orpcClient.markdown.status({ jobId: id })
				setStatus(result.status)
				setProgress(result.progress)
				if (result.markdownContent) setMarkdownContent(result.markdownContent)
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
					status: MarkdownJobStatus
					progress: MarkdownJobProgress
					markdownContent?: string
					error?: string
				}
				if (data.jobId !== jobId) return
				setStatus(data.status)
				setProgress(data.progress)
				if (data.markdownContent) setMarkdownContent(data.markdownContent)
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

		source.addEventListener("markdown-progress", onProgress)
		source.addEventListener("error", () => source.close())

		return () => {
			source.removeEventListener("markdown-progress", onProgress)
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
		setMarkdownContent(null)

		try {
			const result = await orpcClient.markdown.generate({
				url: trimmedUrl,
				title: title.trim() || undefined,
			})
			setJobId(result.jobId)
			startPolling(result.jobId)
			toast.success("Markdown generation started")
		} catch (err) {
			const msg =
				err instanceof Error
					? err.message
					: "Failed to start markdown generation"
			setError(msg)
			setGenerating(false)
			toast.error("Failed to start markdown generation")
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

	const handleCopy = useCallback(async () => {
		if (!markdownContent) return
		try {
			await navigator.clipboard.writeText(markdownContent)
			toast.success("Copied to clipboard")
		} catch {
			toast.error("Failed to copy")
		}
	}, [markdownContent])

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
					<FileText className="h-6 w-6 text-primary" />
					<h1 className="font-bold text-xl">VidBee Markdown Generator</h1>
				</div>
			</header>

			<main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
				<p className="text-muted-foreground text-sm">
					Transform a YouTube transcript into structured markdown
					using AI. Paste a video URL, and the pipeline will download
					the transcript and generate a well-formatted markdown document.
				</p>

				{/* Input */}
				<Card>
					<CardContent className="space-y-4 pt-6">
						<div className="space-y-2">
							<label
								className="font-medium text-sm"
								htmlFor="markdown-url"
							>
								YouTube URL
							</label>
							<div className="flex gap-2">
								<Input
									disabled={generating}
									id="markdown-url"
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
								htmlFor="markdown-title"
							>
								Title (optional)
							</label>
							<Input
								disabled={generating}
								id="markdown-title"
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
								<FileText className="mr-2 h-4 w-4" />
							)}
							{generating ? "Generating..." : "Generate Markdown"}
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
									? "Markdown generated!"
									: isError
										? "Generation failed"
										: "Generating your markdown..."}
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
							{isComplete && markdownContent && (
								<div className="space-y-3">
									<div className="flex justify-end">
										<Button
											onClick={handleCopy}
											size="sm"
											variant="outline"
										>
											<Copy className="mr-2 h-4 w-4" />
											Copy
										</Button>
									</div>
									<pre className="max-h-[600px] overflow-auto rounded-md border bg-muted/50 p-4 font-mono text-sm whitespace-pre-wrap">
										{markdownContent}
									</pre>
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
