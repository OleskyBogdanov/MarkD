import type { Booking, Employee, Item, Stock } from '@/shared/warehouse';
import type { Offer } from '@/shared/offers';
import { OfferBooking } from './OfferBooking';
import type { Save } from './fields';
import { OperationForm } from './OperationForm';
import { StaffForm } from './StaffForm';
import { ProductForm } from './ProductForm';
import './forms.css';

export type Panel =
  | { kind: 'offer'; offer?: Offer }
  | { kind: 'product'; item?: Item }
  | { kind: 'staff'; user?: Employee }
  | { kind: 'cancel'; booking: Booking }
  | { kind: 'ship' | 'move'; item: Item; booking?: Booking };

type PanelProps = { panel: Panel; stock: Stock; save: Save };

export function WarehousePanel({ panel, stock, save }: PanelProps) {
  switch (panel.kind) {
    case 'offer':
      return <OfferBooking initial={panel.offer} stock={stock} save={save} />;
    case 'product':
      return <ProductForm item={panel.item} save={save} />;
    case 'staff':
      return <StaffForm user={panel.user} save={save} />;
    case 'cancel':
      return <section>
        <h3>Снять бронь для «{panel.booking.client}»?</h3>
        <p>Освободится {panel.booking.remaining} шт.</p>
        <button className="wh-primary" onClick={() => save({ action: 'cancel', id: panel.booking.id })}>
          Подтвердить снятие
        </button>
      </section>;
    default:
      return <OperationForm stock={stock} mode={panel.kind} save={save}
        item={stock.items.find(i => i.id === panel.item.id) ?? panel.item}
        booking={stock.bookings.find(b => b.id === panel.booking?.id) ?? panel.booking} />;
  }
}
