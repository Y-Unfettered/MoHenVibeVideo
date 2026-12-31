export function StudioSplash({ waiting }: { waiting?: boolean }) {
  return (
    <div data-studio-splash className="h-full w-full bg-bg-0 flex items-center justify-center">
      {waiting ? (
        <div className="flex flex-col items-center gap-3 text-center px-6" role="status">
          <div className="w-4 h-4 rounded-full border-2 border-border-strong border-t-accent animate-spin motion-reduce:animate-none" />
          <p className="text-xs text-text-muted">
            Waiting for preview server… run{" "}
            <code className="text-text-2 font-mono">npm run dev</code>
          </p>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 text-center px-6" role="status">
          <div className="w-4 h-4 rounded-full bg-studio-accent animate-pulse motion-reduce:animate-none" />
          <p className="text-xs text-text-muted">Connecting to project…</p>
        </div>
      )}
    </div>
  );
}
