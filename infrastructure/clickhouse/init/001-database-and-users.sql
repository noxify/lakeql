-- demo_sales is created by the image through CLICKHOUSE_DB; the statement is a safeguard.
CREATE DATABASE IF NOT EXISTS demo_sales;
CREATE DATABASE IF NOT EXISTS demo_scratch;

-- Read-only user for the manual integration tests. The password must match
-- CLICKHOUSE_READER_PASSWORD in .env.example. The user has no `readonly`
-- setting: LakeQL needs session settings on every request.
CREATE USER IF NOT EXISTS lakeql_reader IDENTIFIED WITH sha256_password BY 'lakeql-reader-local-only';
GRANT SELECT ON demo_sales.* TO lakeql_reader;
