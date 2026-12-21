-- Annulla 20261221130000_servizio_area_prova.sql. Non tocca servizio_dati, svc_dati_ufficiali, dati, approvazioni o audit:
-- i record scritti dall'identità dell'Area di Prova restano (storico), il registro servizio_dati.registro resta.
begin;
alter role svc_dati_area_prova nologin;
drop schema if exists servizio_area_prova cascade;
drop role if exists svc_dati_area_prova;
commit;
