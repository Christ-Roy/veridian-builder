import { registerOTel } from '@vercel/otel';
import { LangfuseExporter } from 'langfuse-vercel';

export function register() {
    registerOTel({ serviceName: 'Veridian Builder Web', traceExporter: new LangfuseExporter() });
}
