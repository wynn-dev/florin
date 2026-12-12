# Transaction identity on upgrade

`20261212215638_transaction_identity` rebuilds `transactions` inside the normal SQLite migration transaction. It copies every original column, including both ends of each transfer, without changing any ID. No other table has a foreign key into this table. It recreates the indexes and outgoing constraints. `changes` is never rewritten.

All supported writers let SQLite assign transaction IDs. `AUTOINCREMENT` remembers the highest committed allocation even after an account cascade, the release of a generated leg, a dropped hold, a restart or a return to the previous binary. Undo creates new rows. Uncommitted inserts can roll back. New budgets still start at 1. Populated upgrades start above the largest live or recorded transaction reference, reserving an additional 2⁴⁸ IDs for unlogged legacy rows. This gap is a precaution, not a reconstruction of missing IDs. IDs stay exact JavaScript integers; allocation fails rather than rounding at the safe integer limit. Future table rebuilds must carry forward `sqlite_sequence`, not just the largest live ID.

## Which old lines can link to a live row?

Before this migration, removing the highest row could free its number. A create alone does not prove continuity. For example, an account deletion and the next account's opening balance can replace a row without an individual delete or create. Neither timestamps nor matching amounts, summaries, names or dates establish identity.

For each live ID, `history_after` records an exclusive change-ID boundary. A line can belong to a prior occupant only if there was both a subsequent loss and a subsequent insertion. Under the legacy writers:

- Possible losses include account deletion, transaction deletion (including an aggregate bank removal), and an update that could drop a transfer counterpart. An update does not remove its own row.
- Possible silent insertions include account creation or update (opening balances and IBKR), and transactions that might create a mirror. A mirror is not its source. Explicit links (`related_id`) only join existing rows.
- The latest possible loss strictly before a possible insertion bounds the uncertain prefix. A single update cannot count as both. For the two latest distinct insertion sources, only the two latest distinct loss groups before each insertion are needed: a row can exclude at most its own group at each step. An explicit create of this ID also excludes every earlier line. These are conservative bounds; unrelated edits that could have changed a mirror can detach genuine older lines.

The remaining lines, including subsequent edits to existing rows, can link normally. Each transfer side has its own boundary. Detached lines stay in Activity as summaries without links; MCP reports their IDs as `historicalEntityId` rather than `entityId`. The raw audit remains available. New pending bank matches are marked so a dropped hold can be unmatched even on a generated leg with no creation line. A legacy hold with no trustworthy creator is left alone. A recorded link between the two IDs protects the other leg unless an explicit deletion or creation superseded it; a standalone “Added” line is not proof of a link. Booking follows only a later, reciprocal, generated leg in the same currency, never a bank/import or potentially linked counterpart. If a generated same-currency transfer is already unbalanced, correct or unlink it before deleting it: Undo cannot recreate the imbalance.

## Limits

An old ID-only request already pointing at a different live row **before** migration cannot identify its former occupant. The migration does not repair old transfers or recover missing history. Use the upgraded app for correct history and transfer edits; an older binary can read and write the upgraded database but retains its old presentation and editing rules. Do not remove the migration or reset the allocation sequence on rollback. External explicit ID assignment, edited audit/sequence tables and restoring an older database over a newer one are outside this guarantee.
