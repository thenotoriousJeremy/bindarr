import { useEffect, useMemo, useState } from 'react';
import { useApi } from '../../utils/useApi';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { displayName } from '../../utils/languages';
import { planView } from '../../utils/plannedPockets';
import { useT } from '../../utils/i18n';

// The open binder's planned pockets: what to draw, what is still to buy, and planning and
// removing. `byHand` is a binder arranged by hand, the only kind that shows them.
export default function usePlannedPockets({ location, compartments, cards, byHand, showToast }) {
  const { t } = useT();
  const id = location?.id;
  const { data, refetch } = useApi(id ? `/api/planned-pockets?location_id=${id}` : null);
  // A card that moves can take a plan along, and a page that goes takes its plans.
  useEffect(() => { refetch(); }, [cards, compartments, refetch]);

  // Only this binder's: the last one's answer stays up while the next is read.
  const plans = useMemo(() => {
    const pages = new Set(compartments.map(c => c.id));
    return (data?.plans || []).filter(p => pages.has(p.compartment_id));
  }, [data, compartments]);
  const view = useMemo(() => planView(byHand ? plans : [], cards, id), [byHand, plans, cards, id]);

  // { compartmentId, pocket } while picking a card for it, and the plan whose sheet is open.
  const [picking, setPicking] = useState(null);
  const [opened, setOpened] = useState(null);
  useEffect(() => { setPicking(null); setOpened(null); }, [id]);

  const put = ({ compartment_id, pocket, card_id }) => sendJson('/api/planned-pockets', 'PUT', { compartment_id, pocket, card_id });

  const plan = async (card) => {
    const { compartmentId, pocket } = picking;
    setPicking(null);
    try {
      await put({ compartment_id: compartmentId, pocket, card_id: card.card_id });
      showToast(t('planned.added', { name: displayName(card) }));
      await refetch();
    } catch (err) { showToast(failureText(t, err, 'planned.errAdd'), { error: true }); }
  };

  const remove = async (planned) => {
    setOpened(null);
    try {
      await sendJson(`/api/planned-pockets/${planned.id}`, 'DELETE');
      showToast(t('planned.removed'), {
        onAction: async () => {
          try { await put(planned); await refetch(); }
          catch (err) { showToast(failureText(t, err, 'planned.errAdd'), { error: true }); }
        }
      });
      await refetch();
    } catch (err) { showToast(failureText(t, err, 'planned.errRemove'), { error: true }); }
  };

  return { plans, view, refetch, picking, setPicking, plan, opened, setOpened, remove };
}
