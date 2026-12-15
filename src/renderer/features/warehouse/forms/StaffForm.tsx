import type { Employee } from '@/shared/warehouse';
import { field, type Save } from './fields';

export const StaffForm = ({ user, save }: { user?: Employee; save: Save }) => {
  return <form className="wh-stack" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save({ action: 'staff', id: user?.id ?? null, version: user?.version ?? null,
      login: field(form, 'login'), name: field(form, 'name'),
      password: String(form.get('password')), admin: form.has('admin'), enabled: form.has('enabled') });
  }}>
    <h3>{user ? 'Карточка сотрудника' : 'Новый сотрудник'}</h3>
    <label>Имя сотрудника<input name="name" required maxLength={150} defaultValue={user?.name} /></label>
    <label>Логин<input name="login" autoComplete="off" required maxLength={80} defaultValue={user?.login} /></label>
    <label>{user ? 'Новый пароль (оставьте пустым, чтобы сохранить текущий)' : 'Пароль'} · от 12 символов
      <input type="password" autoComplete="new-password" name="password" minLength={12} maxLength={256} required={!user} />
    </label>
    <label className="wh-check"><input type="checkbox" name="admin" defaultChecked={user?.admin} />Администратор</label>
    <label className="wh-check"><input type="checkbox" name="enabled" defaultChecked={user?.enabled ?? true} />Доступ разрешён</label>
    <button className="wh-primary">Сохранить сотрудника</button>
  </form>;
};
