const DUBAI_TIME_ZONE = 'Asia/Dubai';

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: DUBAI_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: DUBAI_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

function formatDubaiDate(value) {
  return dateFormatter.format(new Date(value));
}

function formatDubaiDateTime(value) {
  return dateTimeFormatter.format(new Date(value));
}

function getDubaiBusinessDate(value = new Date()) {
  return formatDubaiDate(value);
}

function getDubaiBusinessDayRange(value = new Date()) {
  const businessDate = getDubaiBusinessDate(value);
  const startUtc = new Date(`${businessDate}T00:00:00+04:00`);
  const endUtc = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000);
  return { businessDate, startUtc, endUtc, timeZone: DUBAI_TIME_ZONE };
}

module.exports = {
  DUBAI_TIME_ZONE,
  formatDubaiDate,
  formatDubaiDateTime,
  getDubaiBusinessDate,
  getDubaiBusinessDayRange
};
