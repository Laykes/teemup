# Trinity Arena

**Trinity Arena** ist ein kooperatives MMO-Roguelite für den Browser, in dem du gemeinsam mit Freunden in den Rollen Tank, Healer oder Damage Dealer gegen Gegnerwellen antrittst, Perks sammelst und mächtige Bosse bezwingst. Je mehr Spieler zusammen in die Arena ziehen, desto taktischer und intensiver werden die Kämpfe!

## To-dos

- [ ] **Datenbank-TLS für Produktion korrigieren:** Lokal ist in `.env` `DATABASE_SSL_REJECT_UNAUTHORIZED=false` gesetzt, weil der Supabase-Pooler eine eigene CA nutzt, die Node nicht kennt (`SELF_SIGNED_CERT_IN_CHAIN`). In Produktion stattdessen das Supabase-CA-Zertifikat (Dashboard → Database → SSL Configuration) herunterladen, `DATABASE_SSL_CA=/pfad/zum/prod-supabase.crt` setzen und `DATABASE_SSL_REJECT_UNAUTHORIZED` entfernen.
