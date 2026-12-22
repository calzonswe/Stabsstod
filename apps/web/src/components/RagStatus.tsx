// The function status colour: dot with an explanation, and the legend.
import { useTranslation } from 'react-i18next';
import type { FunctionStatus } from '@stabsstod/shared';

type Rag = FunctionStatus['rag'];

const DOT: Record<Rag, string> = {
  red: 'bg-red-500',
  amber: 'bg-amber-500',
  green: 'bg-green-500',
  grey: 'bg-slate-300',
};

const ORDER: Rag[] = ['red', 'amber', 'green', 'grey'];

export function RagDot({ rag }: { rag: Rag }) {
  const { t } = useTranslation();
  const why = t(`dashboard.rag.${rag}.why`);
  return (
    <span
      role="img"
      className={`inline-block w-3 h-3 rounded-full ${DOT[rag]}`}
      title={why}
      aria-label={why}
    />
  );
}

export function RagLegend() {
  const { t } = useTranslation();
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
      {ORDER.map((rag) => (
        <li key={rag} className="inline-flex items-center gap-1">
          <span
            aria-hidden="true"
            className={`inline-block w-2.5 h-2.5 rounded-full ${DOT[rag]}`}
          />
          {t(`dashboard.rag.${rag}.why`)}
        </li>
      ))}
    </ul>
  );
}
