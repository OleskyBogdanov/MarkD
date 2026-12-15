import type { Stock } from '@/shared/warehouse';
import type { Panel } from '../forms/WarehousePanel';

type Props = { stock: Stock; open: (panel: Panel) => void };

export const StaffList = ({ stock, open }: Props) => (
  <>
    <button className="wh-primary" onClick={() => open({ kind: 'staff' })}>Добавить сотрудника</button>
    <table><thead><tr>
      <th>Сотрудник</th><th>Логин</th><th>Роль</th><th>Доступ</th><th>Действие</th>
    </tr></thead><tbody>{stock.staff.map(user => <tr key={user.id}>
      <th scope="row">{user.name}</th><td>{user.login}</td><td>{user.admin ? 'Администратор' : 'Менеджер'}</td>
      <td>{user.enabled ? 'Разрешён' : 'Закрыт'}</td>
      <td><button onClick={() => open({ kind: 'staff', user })}>Изменить</button></td>
    </tr>)}</tbody></table>
  </>
);
