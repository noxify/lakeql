-- Demo tables with fixed, known rows covering the column type cases.
-- Do not use the Memory engine: the tables must be listed as readable.

CREATE TABLE IF NOT EXISTS demo_sales.type_cases
(
    id UInt32,
    nullable_int Nullable(Int32),
    low_card LowCardinality(String),
    low_card_nullable LowCardinality(Nullable(String)),
    tags Array(String),
    nested_numbers Array(Nullable(Int32)),
    address Tuple(city String, zip Int32),
    pair Tuple(String, UInt8),
    items Array(Tuple(name String, quantity Int32)),
    attributes Map(String, UInt32),
    status Enum8('active' = 1, 'inactive' = 2),
    created_at DateTime('UTC'),
    event_at DateTime64(3, 'UTC'),
    event_local_at DateTime64(3, 'Europe/Berlin'),
    created_local_at DateTime('Europe/Berlin'),
    day Date,
    day32 Date32,
    price Decimal(18, 3),
    nullable_price Nullable(Decimal(18, 3)),
    wide_int Int128,
    wider_uint UInt256,
    ratio Float64,
    is_active Bool
)
ENGINE = MergeTree
ORDER BY id;

INSERT INTO demo_sales.type_cases VALUES
(
    1, 10, 'alpha', 'alpha', ['red', 'green'], [1, NULL, 3],
    ('Springfield', 12345), ('x', 1), [('widget', 2), ('gadget', 5)],
    map('a', 1, 'b', 2), 'active',
    '2026-07-01 12:30:45', '2026-07-01 12:30:45.123', '2026-07-01 12:30:45.123', '2026-07-01 12:30:45',
    '2026-07-01', '2026-07-01', 1234.567, 1234.567,
    170141183460469231731687303715884105727, 115792089237316195423570985008687907853269984665640564039457584007913129639935,
    1.5, true
),
(
    2, NULL, 'beta', NULL, [], [],
    ('Shelbyville', 54321), ('y', 2), [],
    map(), 'inactive',
    '2026-12-31 23:59:59', '2026-12-31 23:59:59.999', '2026-12-31 23:59:59.999', '2026-12-31 23:59:59',
    '2026-12-31', '1900-01-01', -0.001, NULL,
    -170141183460469231731687303715884105728, 0,
    -2.25, false
),
(
    3, -2147483648, 'alpha', 'gamma', ['blue'], [2147483647],
    ('Capital City', 0), ('z', 255), [('thing', 0)],
    map('only', 4294967295), 'active',
    '1970-01-02 00:00:00', '1970-01-01 00:00:00.001', '1970-01-01 00:00:00.001', '1970-01-02 00:00:00',
    '1970-01-01', '2299-12-31', 0, 0,
    0, 1,
    0, true
);

CREATE TABLE IF NOT EXISTS demo_sales.integer_boundaries
(
    id UInt32,
    unsigned_value UInt64,
    nullable_unsigned Nullable(UInt64),
    signed_value Int64,
    nullable_signed Nullable(Int64)
)
ENGINE = MergeTree
ORDER BY id;

-- 9007199254740991 is 2^53 - 1; 9007199254740993 is 2^53 + 1.
INSERT INTO demo_sales.integer_boundaries VALUES
(1, 0, 0, 0, 0),
(2, 9007199254740991, 9007199254740991, 9007199254740991, -9007199254740991),
(3, 9007199254740993, 9007199254740993, 9007199254740993, -9007199254740993),
(4, 18446744073709551615, NULL, 9223372036854775807, NULL),
(5, 1, 18446744073709551615, -9223372036854775808, -9223372036854775808);

CREATE TABLE IF NOT EXISTS demo_sales.products
(
    id UInt32,
    name String,
    category LowCardinality(String),
    price Decimal(10, 2),
    in_stock Bool
)
ENGINE = MergeTree
ORDER BY id;

INSERT INTO demo_sales.products VALUES
(1, 'Sample Widget', 'tools', 9.99, true),
(2, 'Sample Gadget', 'tools', 24.50, true),
(3, 'Sample Gizmo', 'toys', 5.00, false);
