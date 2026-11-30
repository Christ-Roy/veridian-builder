import { api } from '@/trpc/client';
import { CodeProvider, createCodeProviderClient, type Provider } from '@onlook/code-provider';
import type { Branch } from '@onlook/models';
import { toast } from '@onlook/ui/sonner';
import { makeAutoObservable } from 'mobx';
import type { ErrorManager } from '../error';
import { CLISessionImpl, CLISessionType, type CLISession, type TerminalSession } from './terminal';

// Le serveur répond PRECONDITION_FAILED quand le bac à sable n'est pas configuré : pas de nouvel essai.
const estIndisponible = (error: unknown) =>
    (error as { data?: { code?: string } } | null)?.data?.code === 'PRECONDITION_FAILED';

// Refus du plan (FORBIDDEN : plan sans atelier, ou plafond d'ateliers allumés en même temps) : message en clair, pas de
// nouvel essai (30/11 : trois relances muettes, l'aperçu restait vide).
const refusDuPlan = (error: unknown): string | null => {
    const e = error as { data?: { code?: string }; message?: string } | null;
    return e?.data?.code === 'FORBIDDEN' ? (e.message ?? 'Atelier refusé') : null;
};

export class SessionManager {
    provider: Provider | null = null;
    isConnecting = false;
    // Bac à sable non configuré : l'éditeur reste ouvert, l'aperçu affiche « bientôt disponible ».
    indisponible = false;
    /** message du refus du plan, affiché à l'utilisateur ; null si aucun */
    refus: string | null = null;
    terminalSessions = new Map<string, CLISession>();
    activeTerminalSessionId = 'cli';

    constructor(
        private readonly branch: Branch,
        private readonly errorManager: ErrorManager
    ) {
        makeAutoObservable(this);
    }

    async start(sandboxId: string, userId?: string): Promise<void> {
        const MAX_RETRIES = 3;
        const RETRY_DELAY_MS = 2000;

        if (this.isConnecting || this.provider || this.indisponible) {
            return;
        }

        // Projet sans bac à sable (aucun identifiant créé) : rien à connecter.
        if (!sandboxId) {
            this.indisponible = true;
            return;
        }

        this.isConnecting = true;

        const attemptConnection = async () => {
            // Atelier : le navigateur parle au démon du projet ; la session (URL, jeton) vient de sandbox.start.
            const provider = await createCodeProviderClient(CodeProvider.Atelier, {
                providerOptions: {
                    atelier: {
                        projectId: sandboxId,
                        getSession: async (projectId) => {
                            return api.sandbox.start.mutate({ sandboxId: projectId });
                        },
                    },
                },
            });

            this.provider = provider;
            await this.createTerminalSessions(provider);
        };

        let lastError: Error | null = null;

        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
            try {
                await attemptConnection();
                this.isConnecting = false;
                return;
            } catch (error) {
                const refus = refusDuPlan(error);
                if (refus) {
                    this.refus = refus;
                    this.indisponible = true;
                    this.provider = null;
                    this.isConnecting = false;
                    toast.error(refus, { duration: 20_000 });
                    return;
                }
                if (estIndisponible(error)) {
                    this.indisponible = true;
                    this.provider = null;
                    this.isConnecting = false;
                    return;
                }
                lastError = error instanceof Error ? error : new Error(String(error));
                console.error(`Failed to start sandbox session (attempt ${attempt + 1}/${MAX_RETRIES + 1}):`, error);

                this.provider = null;

                if (attempt < MAX_RETRIES) {
                    console.log(`Retrying sandbox connection in ${RETRY_DELAY_MS}ms...`);
                    await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
                }
            }
        }

        this.isConnecting = false;
        throw lastError;
    }

    async restartDevServer(): Promise<boolean> {
        if (!this.provider) {
            console.error('No provider found in restartDevServer');
            return false;
        }
        const { task } = await this.provider.getTask({
            args: {
                id: 'dev',
            },
        });
        if (task) {
            await task.restart();
            return true;
        }
        return false;
    }

    async readDevServerLogs(): Promise<string> {
        const result = await this.provider?.getTask({ args: { id: 'dev' } });
        if (result) {
            return await result.task.open();
        }
        return 'Dev server not found';
    }

    getTerminalSession(id: string) {
        return this.terminalSessions.get(id) as TerminalSession | undefined;
    }

    async createTerminalSessions(provider: Provider) {
        const task = new CLISessionImpl(
            'server',
            CLISessionType.TASK,
            provider,
            this.errorManager,
        );
        this.terminalSessions.set(task.id, task);
        const terminal = new CLISessionImpl(
            'terminal',
            CLISessionType.TERMINAL,
            provider,
            this.errorManager,
        );

        this.terminalSessions.set(terminal.id, terminal);
        this.activeTerminalSessionId = task.id;

        // Initialize the sessions after creation
        try {
            await Promise.all([
                task.initTask(),
                terminal.initTerminal()
            ]);
        } catch (error) {
            console.error('Failed to initialize terminal sessions:', error);
        }
    }

    async disposeTerminal(id: string) {
        const terminal = this.terminalSessions.get(id) as TerminalSession | undefined;
        if (terminal) {
            if (terminal.type === CLISessionType.TERMINAL) {
                await terminal.terminal?.kill();
                if (terminal.xterm) {
                    terminal.xterm.dispose();
                }
            }
            this.terminalSessions.delete(id);
        }
    }

    async hibernate(sandboxId: string) {
        await api.sandbox.hibernate.mutate({ sandboxId });
    }

    async reconnect(sandboxId: string, userId?: string) {
        try {
            if (!this.provider) {
                console.error('No provider found in reconnect');
                return;
            }

            // Check if the session is still connected
            const isConnected = await this.ping();
            if (isConnected) {
                return;
            }

            // Attempt soft reconnect
            await this.provider?.reconnect();

            const isConnected2 = await this.ping();
            if (isConnected2) {
                return;
            }
            await this.restartProvider(sandboxId, userId);
        } catch (error) {
            console.error('Failed to reconnect to sandbox', error);
            this.isConnecting = false;
        }
    }

    async restartProvider(sandboxId: string, userId?: string) {
        if (!this.provider) {
            return;
        }
        await this.provider.destroy();
        this.provider = null;
        await this.start(sandboxId, userId);
    }

    async ping() {
        if (!this.provider) return false;
        try {
            await this.provider.runCommand({ args: { command: 'echo "ping"' } });
            return true;
        } catch (error) {
            console.error('Failed to connect to sandbox', error);
            return false;
        }
    }

    async runCommand(
        command: string,
        streamCallback?: (output: string) => void,
        ignoreError: boolean = false,
    ): Promise<{
        output: string;
        success: boolean;
        error: string | null;
    }> {
        try {
            if (!this.provider) {
                throw new Error('No provider found in runCommand');
            }

            // Append error suppression if ignoreError is true
            const finalCommand = ignoreError ? `${command} 2>/dev/null || true` : command;

            streamCallback?.(finalCommand + '\n');
            const { output } = await this.provider.runCommand({ args: { command: finalCommand } });
            streamCallback?.(output);
            return {
                output,
                success: true,
                error: null,
            };
        } catch (error) {
            console.error('Error running command:', error);
            return {
                output: '',
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error occurred',
            };
        }
    }

    async clear() {
        // probably need to be moved in `Provider.destroy()`
        this.terminalSessions.forEach((terminal) => {
            if (terminal.type === CLISessionType.TERMINAL) {
                terminal.terminal?.kill();
                if (terminal.xterm) {
                    terminal.xterm.dispose();
                }
            }
        });
        if (this.provider) {
            await this.provider.destroy();
        }
        this.provider = null;
        this.isConnecting = false;
        this.terminalSessions.clear();
    }
}
