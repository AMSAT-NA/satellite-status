const { expect, test } = require('@playwright/test');

// Issue #83: the Date Heard day list only offers days that exist in the
// chosen month and year. Server-side rejection of bad dates is covered by
// tests/DateHeardTest.php; these cover the drop-down behavior.

const daySelect = 'select[name="SatDay"]';
const monthSelect = 'select[name="SatMonth"]';
const yearSelect = 'select[name="SatYear"]';

function daysIn(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

async function dayValues(page) {
  return page.locator(`${daySelect} option`).evaluateAll((options) => options.map((o) => o.value));
}

function expectedDays(count) {
  return Array.from({ length: count }, (_, i) => String(i + 1).padStart(2, '0'));
}

test.describe('Date Heard drop-downs', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('each month offers only its own days', async ({ page }) => {
    const year = Number(await page.locator(yearSelect).inputValue());

    for (let month = 1; month <= 12; month++) {
      await page.selectOption(monthSelect, String(month).padStart(2, '0'));
      expect(await dayValues(page), `month ${month}`).toEqual(expectedDays(daysIn(year, month)));
    }
  });

  test('February follows the selected year (28 or 29 days)', async ({ page }) => {
    await page.selectOption(monthSelect, '02');
    const years = await page.locator(`${yearSelect} option`).evaluateAll((options) => options.map((o) => o.value));

    for (const year of years) {
      await page.selectOption(yearSelect, year);
      expect(await dayValues(page), `Feb ${year}`).toEqual(expectedDays(daysIn(Number(year), 2)));
    }
  });

  test('a day that no longer exists falls back to the last day of the month', async ({ page }) => {
    await page.selectOption(monthSelect, '01');
    await page.selectOption(daySelect, '31');

    await page.selectOption(monthSelect, '11');
    await expect(page.locator(daySelect)).toHaveValue('30');

    // Going back to a longer month keeps the chosen day rather than
    // jumping to the end.
    await page.selectOption(monthSelect, '12');
    await expect(page.locator(daySelect)).toHaveValue('30');
  });

  test('a day that still exists is kept when the month changes', async ({ page }) => {
    await page.selectOption(monthSelect, '03');
    await page.selectOption(daySelect, '15');

    await page.selectOption(monthSelect, '02');
    await expect(page.locator(daySelect)).toHaveValue('15');
  });
});
