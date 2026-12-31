# Whether the share service counts open card links

The migration `src/core/storage/migration-steps/card-link-unlimited.ts` adds nullable `card_link_fingerprint.unlimited`,
a column of upstream's card links,
which this build does not offer (`accel/README.md`,
"Card links").
Nothing writes or reads it; the migration runs so the history stays upstream's.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
Dropping the column and removing the migration's history row undoes it.
The format revision therefore stays at 1.
