export default function Page() {
    return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-8">
            <img src="/logo.svg" alt="Logo" width={96} height={96} />
            <h1 className="text-4xl font-semibold tracking-tight">Votre projet est prêt</h1>
            <p className="text-slate-600">Modifiez ce fichier dans l'éditeur pour commencer.</p>
        </main>
    );
}
