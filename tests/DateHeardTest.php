<?php
declare(strict_types=1);

namespace AmsatStatus\Tests;

/**
 * Issue #83: the report form's Date Heard drop-downs used to offer days
 * 01-31 for every month, so Nov 31 or Feb 30 could be submitted.
 *
 * - submit.php rejects any date that isn't a real calendar date, before
 *   the confirmation page and before anything reaches the API. This is
 *   the authoritative check: the drop-downs are browser-side only.
 * - index.php renders the day list for the current month only, with
 *   today selected (and no duplicate "today" option on top).
 *
 * The drop-down's month/year change behavior is browser-side and is
 * covered by tests/frontend/date-heard.spec.js.
 */
final class DateHeardTest extends TestCase
{
    /**
     * Dates that don't exist are rejected with a date-specific message,
     * on both the confirmation step and the Confirm=yes step, and nothing
     * is stored. 2025 is a fixed past, non-leap year, so the future-time
     * check can't be what rejects these.
     */
    public function testInvalidCalendarDatesAreRejected(): void
    {
        $badDates = [
            'Nov 31'                 => ['2025', '11', '31'],
            'Apr 31'                 => ['2025', '04', '31'],
            'Feb 30'                 => ['2025', '02', '30'],
            'Feb 29, non-leap year'  => ['2025', '02', '29'],
            'Day 00'                 => ['2025', '03', '00'],
            'Month 13'               => ['2025', '13', '01'],
            'Non-numeric day'        => ['2025', '03', 'x1'],
            'Missing year'           => ['', '03', '01'],
        ];

        $i = 0;
        foreach ($badDates as $label => [$year, $month, $day]) {
            $call = 'W5DT' . chr(65 + $i++);
            foreach (['no', 'yes'] as $confirm) {
                $body = (string) $this->newGuestClient()->get('/submit.php', [
                    'query' => $this->buildSubmitQuery([
                        'SatCall'  => $call,
                        'SatYear'  => $year,
                        'SatMonth' => $month,
                        'SatDay'   => $day,
                        'Confirm'  => $confirm,
                    ]),
                ])->getBody();

                $this->assertStringContainsString(
                    'not a valid calendar date',
                    $body,
                    "$label (Confirm=$confirm)"
                );
                $this->assertStringNotContainsString('You Entered', $body, "$label (Confirm=$confirm)");
            }
            $this->assertSame(0, $this->countRows('satellite', "callsign='{$call}'"), $label);
        }
    }

    /**
     * The new check must not reject real dates at the edges: Feb 29 in a
     * leap year and a 31st in a 31-day month are stored as entered.
     */
    public function testRealEdgeDatesAreAccepted(): void
    {
        $goodDates = [
            'W5DTLP' => ['2024', '02', '29'],
            'W5DTDC' => ['2025', '12', '31'],
        ];

        foreach ($goodDates as $call => [$year, $month, $day]) {
            $body = (string) $this->newGuestClient()->get('/submit.php', [
                'query' => $this->buildSubmitQuery([
                    'SatCall'  => $call,
                    'SatYear'  => $year,
                    'SatMonth' => $month,
                    'SatDay'   => $day,
                    'SatTime'  => '12:00',
                ]),
            ])->getBody();

            $this->assertStringContainsString('Thank you for your submission', $body, "$year-$month-$day");
            $expected = gmmktime(12, 0, 0, (int) $month, (int) $day, (int) $year);
            $this->assertSame(
                1,
                $this->countRows('satellite', "callsign='{$call}' AND UNIX_TIMESTAMP(observation_time) = {$expected}"),
                "$year-$month-$day"
            );
        }
    }

    /**
     * The form's day list is rendered for the current UTC month: exactly
     * as many days as the month has, unique, with today selected once.
     * The month list has each month once, with the current one selected.
     */
    public function testFormRendersOnlyTheCurrentMonthsDays(): void
    {
        $body = (string) $this->newGuestClient()->get('/')->getBody();

        $days = $this->selectOptions($body, 'SatDay');
        $this->assertSame(range(1, (int) gmdate('t')), array_map('intval', array_keys($days)));
        $this->assertSame([(int) gmdate('j')], array_map('intval', array_keys(array_filter($days))), 'exactly today is selected');

        $months = $this->selectOptions($body, 'SatMonth');
        $this->assertSame(range(1, 12), array_map('intval', array_keys($months)));
        $this->assertSame([(int) gmdate('n')], array_map('intval', array_keys(array_filter($months))), 'exactly this month is selected');
    }

    /**
     * Returns a select's options as value => selected, failing on a
     * duplicate value (the old markup repeated today's month and day).
     * PHP turns keys like "15" into ints ("01" stays a string), so
     * callers compare keys with intval().
     *
     * @return array<string, bool>
     */
    private function selectOptions(string $html, string $name): array
    {
        $this->assertMatchesRegularExpression(
            '#<select name="' . $name . '"[^>]*>(.*?)</select>#s',
            $html,
            "$name select not found"
        );
        preg_match('#<select name="' . $name . '"[^>]*>(.*?)</select>#s', $html, $select);
        preg_match_all('#<option value="([^"]*)"( selected)?>#', $select[1], $matches, PREG_SET_ORDER);

        $options = [];
        foreach ($matches as $match) {
            $this->assertArrayNotHasKey($match[1], $options, "duplicate $name option {$match[1]}");
            $options[$match[1]] = isset($match[2]) && $match[2] !== '';
        }

        return $options;
    }

    private function buildSubmitQuery(array $overrides): array
    {
        return array_merge([
            'SatSubmit'     => 'yes',
            'Confirm'       => 'yes',
            'SatName'       => 'AO-91',
            'SatYear'       => '2025',
            'SatMonth'      => '06',
            'SatDay'        => '15',
            'SatTime'       => '12:00',
            'SatCall'       => 'W5TEST',
            'SatReport'     => 'Heard',
            'SatGridSquare' => 'EM48',
        ], $overrides);
    }
}
