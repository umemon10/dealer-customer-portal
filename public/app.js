(function () {
  'use strict';

  const { apiBaseUrl } = window.PORTAL_CONFIG;
  const view = window.AppointmentView;

  const upcomingList = document.getElementById('upcoming-list');
  const pastList = document.getElementById('past-list');
  const message = document.getElementById('message');
  const dialog = document.getElementById('cancel-dialog');
  const dialogSummary = document.getElementById('cancel-summary');
  const dialogPolicy = document.getElementById('cancel-policy');
  const confirmButton = document.getElementById('cancel-confirm');

  let pendingAppointment = null;
  let actionUpdates = [];
  let deadlineTimer = null;

  function showMessage(text, tone = 'info') {
    message.textContent = text;
    message.dataset.tone = tone;
  }

  function renderAppointment(appointment, now) {
    const item = document.createElement('li');
    item.className = 'appointment';

    const title = document.createElement('h3');
    title.textContent = appointment.service;

    const details = document.createElement('p');
    details.textContent = `${view.formatStart(appointment.start)} · ${appointment.vehicle} · ${appointment.dealer}`;

    const status = document.createElement('span');
    status.className = 'status';
    status.textContent = view.statusLabel(appointment.status);

    item.append(title, details, status);

    const policy = document.createElement('p');
    item.append(policy);
    if (!view.isClosed(appointment)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cancel';
      button.textContent = 'Cancel appointment';
      button.addEventListener('click', () => openCancelDialog(appointment));
      item.append(button);
      actionUpdates.push(() => {
        const state = view.cancellationState(appointment);
        button.disabled = !state.allowed;
        policy.textContent = cancellationCopy(state);
      });
    }
    policy.textContent = cancellationCopy(view.cancellationState(appointment, now));
    return item;
  }

  function cancellationCopy(state) {
    const deadline = state.deadline ? `Online cancellation deadline: ${view.formatDeadline(state.deadline)}.` : '';
    return [deadline, state.message].filter(Boolean).join(' ');
  }

  function updateActions() {
    for (const update of actionUpdates) update();
    if (pendingAppointment) {
      const state = view.cancellationState(pendingAppointment);
      confirmButton.disabled = !state.allowed;
      dialogPolicy.textContent = cancellationCopy(state);
    }
  }

  function scheduleDeadlineUpdates(appointments) {
    clearTimeout(deadlineTimer);
    const now = new Date();
    const delays = appointments.map((appointment) => view.cancellationState(appointment, now))
      .filter((state) => state.allowed)
      .map((state) => Date.parse(state.deadline) - now.getTime() + 1);
    if (delays.length) {
      deadlineTimer = setTimeout(() => {
        updateActions();
        scheduleDeadlineUpdates(appointments);
      }, Math.min(...delays, 2147483647));
    }
  }

  function renderList(list, appointments, emptyText, now) {
    list.replaceChildren();
    if (appointments.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = emptyText;
      list.append(empty);
      return;
    }
    for (const appointment of appointments) {
      list.append(renderAppointment(appointment, now));
    }
  }

  async function loadAppointments({ preserveMessage = false } = {}) {
    try {
      const res = await fetch(`${apiBaseUrl}/api/appointments`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { appointments } = await res.json();
      const now = new Date();
      const { upcoming, past } = view.splitAppointments(appointments, now);
      actionUpdates = [];
      renderList(upcomingList, upcoming, 'You have no upcoming appointments.', now);
      renderList(pastList, past, 'Nothing in the last 90 days.', now);
      updateActions();
      scheduleDeadlineUpdates(appointments);
    } catch {
      const failure = "We couldn't load your appointments. Please refresh the page.";
      showMessage(preserveMessage ? `${message.textContent} ${failure}` : failure, 'error');
    }
  }

  function openCancelDialog(appointment) {
    const state = view.cancellationState(appointment);
    if (!state.allowed) {
      updateActions();
      showMessage(state.message);
      return;
    }
    pendingAppointment = appointment;
    dialogSummary.textContent = `${appointment.service} on ${view.formatStart(appointment.start)}`;
    updateActions();
    dialog.returnValue = '';
    dialog.showModal();
  }

  dialog.addEventListener('close', async () => {
    const appointment = pendingAppointment;
    pendingAppointment = null;
    if (dialog.returnValue !== 'confirm' || !appointment) return;
    const state = view.cancellationState(appointment);
    if (!state.allowed) {
      showMessage(state.message);
      updateActions();
      return;
    }

    try {
      const res = await fetch(`${apiBaseUrl}/api/appointments/${encodeURIComponent(appointment.id)}/cancel`, { method: 'POST' });
      if (res.status === 409) {
        let body;
        try {
          body = await res.json();
        } catch {
          body = null;
        }
        appointment.cancellation = body && body.cancellation;
        updateActions();
        showMessage(view.refusalMessage(appointment.cancellation));
      } else {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        showMessage('Your appointment is canceled.', 'success');
      }
    } catch {
      showMessage('Something went wrong. Please try again.', 'error');
    }
    await loadAppointments({ preserveMessage: true });
  });

  window.addEventListener('focus', updateActions);
  document.addEventListener('visibilitychange', updateActions);
  loadAppointments();
})();
