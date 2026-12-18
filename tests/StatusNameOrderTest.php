<?php
declare(strict_types=1);

namespace AmsatStatus\Tests;

/**
 * frontend-v1 sorts the grid's rows in PHP (status_name_compare), copying
 * the order MariaDB gives the names with ORDER BY name. This checks the
 * copy against the test database, so a collation change (utf8mb3 to
 * utf8mb4_uca1400_ai_ci in Dec 2026, #26 decision 6) can't silently
 * reorder the grid.
 */
final class StatusNameOrderTest extends TestCase
{
    public function testCompareMatchesTheDatabaseCollation(): void
    {
        require_once __DIR__ . '/../frontend/v1/lib/status_api.php';

        // Real catalog shapes, including the pairs the two collations order
        // differently ("AO-7_[U/v]" vs "AO-73", "SO_50" vs "SO-50"), plus
        // every printable ASCII character after a common prefix.
        $names = [
            'AO-7', 'AO-7_[U/v]', 'AO-7_[V/a]', 'AO-73', 'AO-91', 'CAS-4A', 'CAS 4A',
            'ISS_[FM]', 'ISS_[SSTV]', 'ISS-FM', 'IO-117', 'IO-86', 'Lilacsat-1', 'LilacSat-2',
            'QO-100_[NB]', 'QO-100_[WB]', 'RS-44', 'RS44', 'RS83S [FM]', 'RS83S_[SSTV]',
            'SO_50', 'SO-50', 'TEVEL-1', 'TEVEL2', 'XW-2A',
        ];
        for ($c = 33; $c < 127; $c++) {
            $names[] = 'ZZ' . chr($c);
        }
        $names = array_values(array_unique($names));

        $this->db->query('TRUNCATE TABLE satellite_name');
        $stmt = $this->db->prepare(
            "INSERT INTO satellite_name (name, html_element_name, website) VALUES (?, ?, '')"
        );
        foreach ($names as $name) {
            $stmt->bind_param('ss', $name, $name);
            $stmt->execute();
        }
        $stmt->close();

        $result = $this->db->query('SELECT name FROM satellite_name ORDER BY name');
        $fromDb = array_column($result->fetch_all(MYSQLI_ASSOC), 'name');

        for ($i = 1; $i < count($fromDb); $i++) {
            $this->assertLessThanOrEqual(
                0,
                status_name_compare($fromDb[$i - 1], $fromDb[$i]),
                sprintf('MariaDB orders "%s" before "%s"; status_name_compare does not', $fromDb[$i - 1], $fromDb[$i])
            );
        }
        $this->assertCount(count($names), $fromDb);
    }
}
