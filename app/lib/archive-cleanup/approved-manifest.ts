// Tony (13/12/2026 18:08, ora italiana): «APPROVO l'elenco corretto di 46 record eliminabili, che sostituisce definitivamente
// il precedente elenco di 54». 26 record senza revoca, 20 dopo la revoca controllata della relativa approvazione scaduta.
// Esclusi e protetti: i 10 PUN GME da versionare, i 6 valori Terna da integrare, i 2 valori di misura già corretti, le 5
// bollette «Periodo non determinabile», le proposte, le CTE attive e i record collegati. This list is data, not a rule:
// changing it means a new approval and a new fingerprint (manifestSha256), which the execution checks.
import type { ArchiveCleanupManifest } from "./plan";

export const APPROVED_MANIFEST_SHA256 = "946c6c36c305a5b46b86172059bda632f6e8a25fa219439f75ca94dab123f596";

export const APPROVED_ARCHIVE_CLEANUP_MANIFEST: ArchiveCleanupManifest = {
 "approvedBy": "Tony",
 "approvedAt": "2026-12-13T17:08:16Z",
 "protected": [
  {
   "ref": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "f5eae789-1612-4f7e-ade0-b2ceda1c4acb"
   },
   "reason": "«Periodo non determinabile»"
  },
  {
   "ref": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "7f70ab30-30e4-4c10-8b7b-74ae7cb4f44d"
   },
   "reason": "«Periodo non determinabile»"
  },
  {
   "ref": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "1cb5de19-0ac9-46d2-b859-0ba6ce1b30c4"
   },
   "reason": "«Periodo non determinabile»"
  },
  {
   "ref": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "a7389bd6-6dba-493b-a3b0-eed7d6e967f4"
   },
   "reason": "«Periodo non determinabile»"
  },
  {
   "ref": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "67e86bff-4a85-433d-abe5-c0449829e971"
   },
   "reason": "«Periodo non determinabile»"
  },
  {
   "ref": {
    "collection": "cte-archives",
    "tenantId": "tenant_energia-priva",
    "recordId": "cte-ingestion-9a197855-2f1e-4e44-97ef-279eab0b52a8"
   },
   "reason": "CTE con collegamenti (copia già eliminata commercialmente)"
  },
  {
   "ref": {
    "collection": "cte-archives",
    "tenantId": "tenant_energia-priva",
    "recordId": "cte-ingestion-0d73348b-b824-4d50-abeb-a62448f5fde4"
   },
   "reason": "CTE con collegamenti (copia già eliminata commercialmente)"
  },
  {
   "ref": {
    "collection": "cte-archives",
    "tenantId": "tenant_energia-priva",
    "recordId": "cte-ingestion-6504a8b7-b6a1-4206-b973-943452fff162"
   },
   "reason": "CTE con collegamenti (copia già eliminata commercialmente)"
  },
  {
   "ref": {
    "collection": "market-archives",
    "tenantId": "tenant_energia-priva",
    "recordId": "gme-pun-2026-07"
   },
   "reason": "PUN derivato citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "market-archives",
    "tenantId": "tenant_energia-priva",
    "recordId": "gme-pun-2026-08"
   },
   "reason": "PUN derivato citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "market-archives",
    "tenantId": "tenant_energia-priva",
    "recordId": "gme-pun-2026-09"
   },
   "reason": "PUN derivato citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_5cf2e01ba02b8da116d6b2cc"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_fefe54c5d383b0aaf31e5047"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_455dad2e95dcdefad7a56903"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_1b7565be428fc06380c0e4dd"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_de78324677fb414d9a703160"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_938f0d6b5744f02508163531"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_2641c83d9572547c34019fd1"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_7994ecdcced502295a6a2a5c"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_a7474cac846489646a7ff94b"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_8fbf9e0d5aa3e40b713b8831"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_b7f58462e3d9cbeb88e5ae77"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_e3a4ee45aaf0524f89808883"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_ef47032f52925d76f299f172"
   },
   "reason": "valore ARERA citato da proposte o confronti"
  },
  {
   "ref": {
    "collection": "market-archives",
    "tenantId": "tenant_energia-priva",
    "recordId": "gme-pun-2026-06"
   },
   "reason": "versione madre di gme-pun-2026-06-v2"
  }
 ],
 "replacements": [],
 "integrations": [],
 "deletions": [
  {
   "ref": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "2456731a-57ec-4d2c-9f10-47a63e508f9a"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "2dbbcd29-1b8d-48cf-ba7a-b77586b2081f"
   }
  },
  {
   "ref": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "3aafa4a1-b295-4d40-a32d-d99bae2b7a06"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "6f455375-2a84-4271-8fae-807c2d58dc56"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "2f0935e7-ee57-4ba0-add8-697b0f71089a"
   }
  },
  {
   "ref": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "7d4b5bc3-8fba-4e32-968f-57f654f735c2"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "bills",
    "tenantId": "tenant_energia-priva",
    "recordId": "2c95298d-5af5-41e4-8bbb-256c8069f447"
   }
  },
  {
   "ref": {
    "collection": "official-documents",
    "tenantId": "tenant_piattaforma",
    "recordId": "official-document_8d741fa13066ae90dc3a3e75da2e2cb58338d1b4"
   },
   "category": "RIFIUTATO",
   "keeper": {
    "collection": "official-documents",
    "tenantId": "tenant_piattaforma",
    "recordId": "official-document_73786fd6bd7250e158fd3a2ab8fe1108e7c66590"
   }
  },
  {
   "ref": {
    "collection": "official-documents",
    "tenantId": "tenant_piattaforma",
    "recordId": "official-document_fb2ec3ac7b1d3263074d99d6effed82bb2a56289"
   },
   "category": "RIFIUTATO",
   "keeper": {
    "collection": "official-documents",
    "tenantId": "tenant_piattaforma",
    "recordId": "official-document_73786fd6bd7250e158fd3a2ab8fe1108e7c66590"
   }
  },
  {
   "ref": {
    "collection": "market-archives",
    "tenantId": "tenant_energia-priva",
    "recordId": "gme-pun-2026-04"
   },
   "category": "DERIVATO_NON_CONFORME"
  },
  {
   "ref": {
    "collection": "market-archives",
    "tenantId": "tenant_energia-priva",
    "recordId": "gme-pun-2026-05"
   },
   "category": "DERIVATO_NON_CONFORME"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_0b01633b4fa85a0a202497f6"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_644654761810d88fb8cf809f"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_1a2b859880fb8a1f41d2fd1b"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_c2a0b1492f04adb4c7132b29"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_2343a0f7b87b48d3bef81da8"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_1f326b62adc3fd109fc1463e"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_5342d283d57cbb4ff7841bde"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_b4a38d3a3af0cf84b8cd3721"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_64cf317273756d3657521118"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_d6c7f5e60fccc6150997388a"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_9813e8caab33e477b4ac180b"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_c75e8096853ef7eee64a3ab7"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_9b3e013a9fbbc0c0b37f56e8"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_1d92fe134d71a3893ad7e369"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_ac87bad98760fcd25250e1ac"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_ab2d62f05576b41b14b02c3b"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_c1e5b25be521b4781442c688"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_418dd89374ee864fd6b369a2"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_fa95f5ffae5f1637e2932ab9"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_99191fa299ce54ce36b22e31"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_093bae6d03c7655a31db938f"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_de5565dd75d1449e85451700"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_1fd9a43eda43bbc47a52af84"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_17005bc20505b449084ed66c"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_4e94f87f3133f2e267086d5d"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_860061f6f3d1b37d079c8a0d"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_5cbd2a092768eccf0c7ed0a2"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_9f8d1393c3e61e4e7d8708bf"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_7883dc6bb4ff623e62902559"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_68aecf7ba29938c944a30e10"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_aaec73747aab89f7ef3d1b0f"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_10986277de5297752fa2361c"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_af1d56fd8e0005131d54010a"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_6c72597249371f926a5cc6f7"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_c0c52a7cfd6ece08c8f12700"
   },
   "category": "DUPLICATO",
   "keeper": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_984e0035c9ff7624990fd6e8"
   }
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_13c93b0d101b0cedffc2b1bd"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_24a054e2e77455d51f8c52e7"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_2f5cd828e294b09e4d4426b9"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_33adb5cc284d547f65f6776d"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_b13e161438c5b877b172b311"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_c2a0b1492f04adb4c7132b29"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_c75e8096853ef7eee64a3ab7"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_c885cfa2f30045566cb07a48"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_db47557a0a130ea1713e738f"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_energia-priva",
    "recordId": "arera_ee747c49e87e93281772254b"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_0c633c80caff45fe1de7d768"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_1f34c81a32ca42e711947df6"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_2238504fcca9103c354f332a"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_268439bd114abfc1f903f058"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_5385df47a1d905b83a852822"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_5698d11f0cae313be14b15de"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_5d16e7ba9629ab8f0a976653"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_a75c4c871849728bcfa2be80"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_ad00744e1d48b3522620a94b"
   },
   "category": "SCADUTO"
  },
  {
   "ref": {
    "collection": "regulatory-values",
    "tenantId": "tenant_piattaforma",
    "recordId": "arera_f8b931ca250855803ab93c5b"
   },
   "category": "SCADUTO"
  }
 ]
};

/** Kept out of this cleanup on purpose (Tony 17:08), shown for clarity. */
export const ARCHIVE_CLEANUP_EXCLUSIONS: readonly string[] = [
  "10 PUN GME giugno–ottobre: versionamento separato dal servizio dati",
  "6 valori Terna capacity off-peak Q3/Q4 2026: integrazione separata",
  "2 valori di misura fissa (21,8469 €/POD/anno già approvato): nessuna modifica",
  "5 bollette «Periodo non determinabile», proposte, CTE attive e record collegati: protetti",
];

/** Outcome of the definitive dry run Tony approved (13/12/2026, planSha256 below): which records need a revocation first,
 * the version seen and the reason. Shown in the Control Room next to the live dry run, which must agree with it. */
export const APPROVED_DRY_RUN = {
  checkedAt: "2026-12-13T17:30:00.000Z",
  planSha256: "ce52800c0b28a779b7fdd5b02cdc9e65cdb572037492036e3eeb63b8d152a2ff",
  records: [
 {
  "key": "bills|tenant_energia-priva|2456731a-57ec-4d2c-9f10-47a63e508f9a",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "bills|tenant_energia-priva|3aafa4a1-b295-4d40-a32d-d99bae2b7a06",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "bills|tenant_energia-priva|6f455375-2a84-4271-8fae-807c2d58dc56",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "bills|tenant_energia-priva|7d4b5bc3-8fba-4e32-968f-57f654f735c2",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "official-documents|tenant_piattaforma|official-document_8d741fa13066ae90dc3a3e75da2e2cb58338d1b4",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "official-documents|tenant_piattaforma|official-document_fb2ec3ac7b1d3263074d99d6effed82bb2a56289",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "market-archives|tenant_energia-priva|gme-pun-2026-04",
  "verdict": "ELIMINABILE",
  "expectedVersion": 3,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "market-archives|tenant_energia-priva|gme-pun-2026-05",
  "verdict": "ELIMINABILE",
  "expectedVersion": 3,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_0b01633b4fa85a0a202497f6",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_1a2b859880fb8a1f41d2fd1b",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "scaduto oltre 4 mesi come la sua copia"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_2343a0f7b87b48d3bef81da8",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_5342d283d57cbb4ff7841bde",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_64cf317273756d3657521118",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_9813e8caab33e477b4ac180b",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "scaduto oltre 4 mesi come la sua copia"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_9b3e013a9fbbc0c0b37f56e8",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_ac87bad98760fcd25250e1ac",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_c1e5b25be521b4781442c688",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_fa95f5ffae5f1637e2932ab9",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_093bae6d03c7655a31db938f",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_1fd9a43eda43bbc47a52af84",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_4e94f87f3133f2e267086d5d",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_5cbd2a092768eccf0c7ed0a2",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_7883dc6bb4ff623e62902559",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_aaec73747aab89f7ef3d1b0f",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_af1d56fd8e0005131d54010a",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_c0c52a7cfd6ece08c8f12700",
  "verdict": "ELIMINABILE",
  "expectedVersion": 1,
  "reasons": [
   "nessun collegamento, motivo confermato"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_13c93b0d101b0cedffc2b1bd",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-07-01 → 2025-08-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_24a054e2e77455d51f8c52e7",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-12-01 → 2026-01-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_2f5cd828e294b09e4d4426b9",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-10-01 → 2025-11-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_33adb5cc284d547f65f6776d",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-08-01 → 2025-09-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_b13e161438c5b877b172b311",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-11-01 → 2025-12-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_c2a0b1492f04adb4c7132b29",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2026-02-01 → 2026-03-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_c75e8096853ef7eee64a3ab7",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2026-01-01 → 2026-02-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_c885cfa2f30045566cb07a48",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2026-02-01 → 2026-03-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_db47557a0a130ea1713e738f",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-09-01 → 2025-10-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_energia-priva|arera_ee747c49e87e93281772254b",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2026-01-01 → 2026-02-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_0c633c80caff45fe1de7d768",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2026-01-01 → 2026-02-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_1f34c81a32ca42e711947df6",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-12-01 → 2026-01-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_2238504fcca9103c354f332a",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-07-01 → 2025-08-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_268439bd114abfc1f903f058",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2026-02-01 → 2026-03-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_5385df47a1d905b83a852822",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-10-01 → 2025-11-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_5698d11f0cae313be14b15de",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2026-02-01 → 2026-03-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_5d16e7ba9629ab8f0a976653",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-09-01 → 2025-10-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_a75c4c871849728bcfa2be80",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2026-01-01 → 2026-02-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_ad00744e1d48b3522620a94b",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-11-01 → 2025-12-01 scaduta: va revocata prima, con audit"
  ]
 },
 {
  "key": "regulatory-values|tenant_piattaforma|arera_f8b931ca250855803ab93c5b",
  "verdict": "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA",
  "expectedVersion": 1,
  "reasons": [
   "approvazione del periodo 2025-08-01 → 2025-09-01 scaduta: va revocata prima, con audit"
  ]
 }
] as readonly { readonly key: string; readonly verdict: "ELIMINABILE" | "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA"; readonly expectedVersion: number; readonly reasons: readonly string[] }[],
} as const;
