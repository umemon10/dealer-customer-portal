(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AppointmentView = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const HISTORY_DAYS = 90;

  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;

  const CLOSED_STATUSES = ['completed', 'canceled', 'no_show'];

  const STATUS_LABELS = {
    booked: 'Booked',
    checked_in: 'Checked in',
    in_service: 'In service',
    ready_for_pickup: 'Ready for pickup',
    completed: 'Completed (vehicle picked up)',
    canceled: 'Canceled',
    no_show: 'No-show',
  };

  function statusLabel(status) {
    return Object.hasOwn(STATUS_LABELS, status) ? STATUS_LABELS[status] : 'Status unavailable';
  }

  function isClosed(appointment) {
    return CLOSED_STATUSES.includes(appointment.status);
  }

  const UNAVAILABLE = 'Online cancellation information is unavailable. Please call your dealer for help.';
  const CUTOFF_REASON = 'The online cancellation deadline has passed. Please call your dealer and speak with your service advisor to request a change.';
  const REASON_CODES = [
    'cutoff_passed', 'checked_in', 'in_service', 'ready_for_pickup',
    'completed', 'canceled', 'no_show', 'status_not_cancelable',
  ];

  function validCancellation(cancellation) {
    if (!cancellation || typeof cancellation.allowed !== 'boolean' ||
        typeof cancellation.deadline !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(cancellation.deadline) ||
        !Number.isFinite(Date.parse(cancellation.deadline)) ||
        new Date(cancellation.deadline).toISOString() !== cancellation.deadline) return false;
    return cancellation.allowed
      ? cancellation.reason === null && cancellation.reasonCode === null
      : typeof cancellation.reason === 'string' && cancellation.reason.trim().length > 0 &&
        REASON_CODES.includes(cancellation.reasonCode);
  }

  function refusalMessage(cancellation) {
    return validCancellation(cancellation) && !cancellation.allowed ? cancellation.reason : UNAVAILABLE;
  }

  function cancellationState(appointment, now = new Date()) {
    const cancellation = appointment.cancellation;
    if (!validCancellation(cancellation) ||
        (cancellation.allowed && appointment.status !== 'booked')) {
      return { allowed: false, deadline: null, message: UNAVAILABLE };
    }
    if (!cancellation.allowed) {
      return { allowed: false, deadline: cancellation.deadline, message: refusalMessage(cancellation) };
    }
    if (!Number.isFinite(now.getTime()) || now.getTime() > Date.parse(cancellation.deadline)) {
      return { allowed: false, deadline: cancellation.deadline, message: CUTOFF_REASON };
    }
    return { allowed: true, deadline: cancellation.deadline, message: '' };
  }

  function canShowCancel(appointment, now = new Date()) {
    return cancellationState(appointment, now).allowed;
  }

  function formatDeadline(iso, locale = 'en-US') {
    return new Date(iso).toLocaleString(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      fractionalSecondDigits: 3,
      timeZone: 'UTC',
      timeZoneName: 'short',
    });
  }

  function splitAppointments(appointments, now = new Date()) {
    const historyStart = now.getTime() - HISTORY_DAYS * DAY_MS;
    const upcoming = [];
    const past = [];
    for (const appointment of appointments) {
      if (!isClosed(appointment)) {
        upcoming.push(appointment);
      } else if (Date.parse(appointment.start) >= historyStart) {
        past.push(appointment);
      }
    }
    upcoming.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    past.sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
    return { upcoming, past };
  }

  function formatStart(iso, locale = 'en-US') {
    return new Date(iso).toLocaleString(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }

  return {
    HISTORY_DAYS,
    CLOSED_STATUSES,
    statusLabel,
    isClosed,
    canShowCancel,
    cancellationState,
    refusalMessage,
    formatDeadline,
    splitAppointments,
    formatStart,
  };
});
