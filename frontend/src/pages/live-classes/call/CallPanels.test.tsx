import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatPanel, PeoplePanel, type CallPerson } from './CallPanels.js';

const person = (name: string, overrides: Partial<CallPerson> = {}): CallPerson => ({
  id: name,
  name,
  isMe: false,
  isTeacher: false,
  canSpeak: false,
  micOn: false,
  handUp: false,
  ...overrides,
});
const PEOPLE = [
  person('Arjun'),
  person('Dev', { canSpeak: true, micOn: true }),
  person('Meera', { isTeacher: true, canSpeak: true, isMe: true }),
  person('Riya', { handUp: true }),
];

describe('PeoplePanel', () => {
  it('puts raised hands first; a teacher lets students speak or stops them', async () => {
    const onAllow = vi.fn(async () => {});
    render(<PeoplePanel people={PEOPLE} onAllow={onAllow} onClose={() => {}} />);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'RiyaHand raisedLet speak',
      'Meera (you)Teacher',
      'DevSpeakingStop',
      'ArjunListeningLet speak',
    ]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Let Riya speak' }));
    await user.click(screen.getByRole('button', { name: 'Stop Dev from speaking' }));
    expect(onAllow.mock.calls).toEqual([
      ['Riya', true],
      ['Dev', false],
    ]);
  });

  it('gives students no controls', () => {
    render(<PeoplePanel people={PEOPLE} onClose={() => {}} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
  });
});

describe('ChatPanel', () => {
  it('shows text as text, and keeps a message that could not be sent', async () => {
    const onSend = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    render(
      <ChatPanel
        messages={[
          { key: '1', name: 'Riya', text: '<b>hi</b>', isMe: false, isTeacher: false },
          { key: '2', name: 'Meera', text: 'Hello', isMe: false, isTeacher: true },
        ]}
        onSend={onSend}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('<b>hi</b>')).toBeInTheDocument();
    expect(screen.getByText('Meera (teacher)')).toBeInTheDocument();
    const user = userEvent.setup();
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    await user.type(screen.getByLabelText('Message'), ' A question ');
    await user.click(send);
    expect(await screen.findByText('Not sent. Try again.')).toBeInTheDocument();
    expect(screen.getByLabelText('Message')).toHaveValue('A question');
    await user.click(send);
    expect(onSend).toHaveBeenLastCalledWith('A question');
    expect(screen.getByLabelText('Message')).toHaveValue('');
  });
});
