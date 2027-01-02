An account's name with a pencil to change it, for panels that show accounts.
```jsx
<AccountName name={provider.accountLabel ?? provider.label} accountId={provider.accountId} settings={settings}/>
```
Without `accountId` or `settings` it is the name alone, as plain text.
The pencil is a quiet 22px `IconButton` labeled "Rename {name}", always visible and a Tab stop, never revealed on hover.
It opens a field holding the name, with Save and Cancel; Enter saves, Escape cancels, and focus returns to the pencil.
A refused name stays in the field with the reason under it.
A name is drawn as the person wrote it: no uppercase transform, even inside a `MicroLabel`.
Settings draws the same pencil beside each account's name, opening the row's own name field.
