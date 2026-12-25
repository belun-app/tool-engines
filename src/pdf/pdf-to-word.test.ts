import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { PASSWORD_REQUIRED, WRONG_PASSWORD } from "./_pdf-lib.js";
import { extractPdfText, formatFileSize, glyphNameToUnicode, pdfToWord } from "./pdf-to-word.js";

/** Encrypted PDFs made with pypdf 6.12 (owner password "owner-pw"), two pages: */
/** "Hello from page one" / "Second line" and a Flate-compressed "Compressed page two". */
const ENCRYPTED: Record<string, string> = {
  rc4_40_empty:
    "JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4KZW5kb2JqCjIgMC" +
    "BvYmoKPDwKL1R5cGUgL1BhZ2VzCi9LaWRzIFsgMyAwIFIgNSAwIFIgXQovQ291bnQgMgovUmVzb3VyY2VzIDw8Ci9G" +
    "b250IDw8Ci9GMSA3IDAgUgo+Pgo+Pgo+PgplbmRvYmoKMyAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMC" +
    "BSCi9NZWRpYUJveCBbIDAgMCA1OTUgODQyIF0KL0NvbnRlbnRzIDQgMCBSCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwK" +
    "L0YxIDcgMCBSCj4+Cj4+Cj4+CmVuZG9iago0IDAgb2JqCjw8Ci9MZW5ndGggNzYKPj4Kc3RyZWFtCmGcnCqNw0KoIg" +
    "VlYB6crWdHTkfH1ALWNhgUcwLwwjPyQousQWt2pXiz8ChSPsBu+AvDq+vu6+gIhTWgb6daJ5CFJEUDoXRWHdlOLL0K" +
    "ZW5kc3RyZWFtCmVuZG9iago1IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9QYXJlbnQgMiAwIFIKL01lZGlhQm94IFsgMC" +
    "AwIDU5NSA4NDIgXQovQ29udGVudHMgNiAwIFIKL1Jlc291cmNlcyA8PAovRm9udCA8PAovRjEgNyAwIFIKPj4KPj4K" +
    "Pj4KZW5kb2JqCjYgMCBvYmoKPDwKL0ZpbHRlciAvRmxhdGVEZWNvZGUKL0xlbmd0aCA1Ngo+PgpzdHJlYW0KkqfuYK" +
    "oe1bHe5Ha2IBO2E7n1CjmbC8u01iGDv5FaAKvZqCeGxEMvo4sMp7AK1EfaYXcH2ZYwZjYKZW5kc3RyZWFtCmVuZG9i" +
    "ago3IDAgb2JqCjw8Ci9UeXBlIC9Gb250Ci9TdWJ0eXBlIC9UeXBlMQovQmFzZUZvbnQgL0hlbHZldGljYQo+Pgplbm" +
    "RvYmoKOCAwIG9iago8PAovViAxCi9SIDIKL0xlbmd0aCA0MAovUCA0Mjk0OTY3MjkyCi9GaWx0ZXIgL1N0YW5kYXJk" +
    "Ci9PIDw1ZjE1MTRiNmFkNTJlZTI0YmY2OThlNzM2OTczY2IwMWUzMmJiNzNhMDg5MGEzNGIzZjViNWQ4MmYyM2Q2Yj" +
    "Q5PgovVSA8OGFkYmM2ODVhOTI1ODgxZWVmYzRhZjZhMGJjOWYzNGRjOWI3ZGNkOTg3MmYzNDkxYzRiMDA3ODQ0ZTcy" +
    "ODgyNj4KPj4KZW5kb2JqCnhyZWYKMCA5CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMD" +
    "AwMDAwMDY0IDAwMDAwIG4gCjAwMDAwMDAxNjggMDAwMDAgbiAKMDAwMDAwMDI5NiAwMDAwMCBuIAowMDAwMDAwNDIy" +
    "IDAwMDAwIG4gCjAwMDAwMDA1NTAgMDAwMDAgbiAKMDAwMDAwMDY3NyAwMDAwMCBuIAowMDAwMDAwNzQ3IDAwMDAwIG" +
    "4gCnRyYWlsZXIKPDwKL1NpemUgOQovUm9vdCAxIDAgUgovSUQgWyA8MzYzMTM5MzMzMjY1NjYzMzMxMzE2MTYyMzkz" +
    "NjMxNjY2MTY0NjMzMDY1MzAzODMyNjE2NDY2MzE2NDY1NjQ2Mj4gPDM2MzEzOTMzMzI2NTY2MzMzMTMxNjE2MjM5Mz" +
    "YzMTY2NjE2NDYzMzA2NTMwMzgzMjYxNjQ2NjMxNjQ2NTY0NjI+IF0KL0VuY3J5cHQgOCAwIFIKPj4Kc3RhcnR4cmVm" +
    "Cjk2MQolJUVPRgo=",
  rc4_128_secret:
    "JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4KZW5kb2JqCjIgMC" +
    "BvYmoKPDwKL1R5cGUgL1BhZ2VzCi9LaWRzIFsgMyAwIFIgNSAwIFIgXQovQ291bnQgMgovUmVzb3VyY2VzIDw8Ci9G" +
    "b250IDw8Ci9GMSA3IDAgUgo+Pgo+Pgo+PgplbmRvYmoKMyAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMC" +
    "BSCi9NZWRpYUJveCBbIDAgMCA1OTUgODQyIF0KL0NvbnRlbnRzIDQgMCBSCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwK" +
    "L0YxIDcgMCBSCj4+Cj4+Cj4+CmVuZG9iago0IDAgb2JqCjw8Ci9MZW5ndGggNzYKPj4Kc3RyZWFtCov37WvyjilCpp" +
    "Vq182ATCHFSclkEbyhATOo7EZbullXlJeNPJ8GGz+ZUR1wH1oglUcaFBdoETrPf/CNSss/+Pigyo6WzWt2wRcbVV0K" +
    "ZW5kc3RyZWFtCmVuZG9iago1IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9QYXJlbnQgMiAwIFIKL01lZGlhQm94IFsgMC" +
    "AwIDU5NSA4NDIgXQovQ29udGVudHMgNiAwIFIKL1Jlc291cmNlcyA8PAovRm9udCA8PAovRjEgNyAwIFIKPj4KPj4K" +
    "Pj4KZW5kb2JqCjYgMCBvYmoKPDwKL0ZpbHRlciAvRmxhdGVEZWNvZGUKL0xlbmd0aCA1Ngo+PgpzdHJlYW0KU8ZX0L" +
    "AZRlDbshPsu+Ik6bdrySayY2R2FGx7m9mUaWMouOlRRsV7ckhzHVHnREQ/xMhHRlYMiNcKZW5kc3RyZWFtCmVuZG9i" +
    "ago3IDAgb2JqCjw8Ci9UeXBlIC9Gb250Ci9TdWJ0eXBlIC9UeXBlMQovQmFzZUZvbnQgL0hlbHZldGljYQo+Pgplbm" +
    "RvYmoKOCAwIG9iago8PAovViAyCi9SIDMKL0xlbmd0aCAxMjgKL1AgNDI5NDk2NzI5MgovRmlsdGVyIC9TdGFuZGFy" +
    "ZAovTyA8OTU0NzdjYzBlZjc4ZDNlNWNkNTlhZDE0ZWZlZmM1ZmNkMzcxZTk5ZmY1NjA5NzQyOGE1ODQ2ODNlODUwZD" +
    "U4NT4KL1UgPGUwN2Q5YzVmMjNkYjEzYTE1MDgxYjVlMGNlN2UyNjVhMjhiZjRlNWU0ZTc1OGE0MTY0MDA0ZTU2ZmZm" +
    "YTAxMDg+Cj4+CmVuZG9iagp4cmVmCjAgOQowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMD" +
    "AwMDAwMDA2NCAwMDAwMCBuIAowMDAwMDAwMTY4IDAwMDAwIG4gCjAwMDAwMDAyOTYgMDAwMDAgbiAKMDAwMDAwMDQy" +
    "MiAwMDAwMCBuIAowMDAwMDAwNTUwIDAwMDAwIG4gCjAwMDAwMDA2NzcgMDAwMDAgbiAKMDAwMDAwMDc0NyAwMDAwMC" +
    "BuIAp0cmFpbGVyCjw8Ci9TaXplIDkKL1Jvb3QgMSAwIFIKL0lEIFsgPDM2MzEzOTMzMzI2NTY2MzMzMTMxNjE2MjM5" +
    "MzYzMTY2NjE2NDYzMzA2NTMwMzgzMjYxNjQ2NjMxNjQ2NTY0NjI+IDwzNjMxMzkzMzMyNjU2NjMzMzEzMTYxNjIzOT" +
    "M2MzE2NjYxNjQ2MzMwNjUzMDM4MzI2MTY0NjYzMTY0NjU2NDYyPiBdCi9FbmNyeXB0IDggMCBSCj4+CnN0YXJ0eHJl" +
    "Zgo5NjIKJSVFT0YK",
  aes128_empty:
    "JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4KZW5kb2JqCjIgMC" +
    "BvYmoKPDwKL1R5cGUgL1BhZ2VzCi9LaWRzIFsgMyAwIFIgNSAwIFIgXQovQ291bnQgMgovUmVzb3VyY2VzIDw8Ci9G" +
    "b250IDw8Ci9GMSA3IDAgUgo+Pgo+Pgo+PgplbmRvYmoKMyAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMC" +
    "BSCi9NZWRpYUJveCBbIDAgMCA1OTUgODQyIF0KL0NvbnRlbnRzIDQgMCBSCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwK" +
    "L0YxIDcgMCBSCj4+Cj4+Cj4+CmVuZG9iago0IDAgb2JqCjw8Ci9MZW5ndGggOTYKPj4Kc3RyZWFtCivsd5o1+N3EMx" +
    "6mgRdFP6wF5Tv63wZ27DpKZpmKcm8u21Fui6b5BkXW/m4SRF/ic5VEjZLrvnrwOI3wq7/mBLqiM8V/oOH/QU4rYUJT" +
    "d2PK06KleSm0pLzfJZ337gcAzQplbmRzdHJlYW0KZW5kb2JqCjUgMCBvYmoKPDwKL1R5cGUgL1BhZ2UKL1BhcmVudC" +
    "AyIDAgUgovTWVkaWFCb3ggWyAwIDAgNTk1IDg0MiBdCi9Db250ZW50cyA2IDAgUgovUmVzb3VyY2VzIDw8Ci9Gb250" +
    "IDw8Ci9GMSA3IDAgUgo+Pgo+Pgo+PgplbmRvYmoKNiAwIG9iago8PAovRmlsdGVyIC9GbGF0ZURlY29kZQovTGVuZ3" +
    "RoIDgwCj4+CnN0cmVhbQoJHLPn2VaAPo/4RDZJOEyGAlW+iU5xGSyQLmyVBbzi0ctGNaZrJbMos/f4fcCswCTpCZAm" +
    "kXayBa5gkn9FhzNMVVcNwc3RvIvXiqc+aLhX7wplbmRzdHJlYW0KZW5kb2JqCjcgMCBvYmoKPDwKL1R5cGUgL0Zvbn" +
    "QKL1N1YnR5cGUgL1R5cGUxCi9CYXNlRm9udCAvSGVsdmV0aWNhCj4+CmVuZG9iago4IDAgb2JqCjw8Ci9WIDQKL1Ig" +
    "NAovTGVuZ3RoIDEyOAovUCA0Mjk0OTY3MjkyCi9GaWx0ZXIgL1N0YW5kYXJkCi9PIDxjZTlkNTFlY2M0Nzk3MTFiZT" +
    "cwN2FkMzc5YTU0YTBmNGIzMDkxNmQzMjQwMDg3ZWNhNWUyM2YxNWIyODM5M2YzPgovVSA8YjgzYTZjNDgxNTc1NzRi" +
    "Mjg0ZDlmZTIxY2MzMGU3YmQyOGJmNGU1ZTRlNzU4YTQxNjQwMDRlNTZmZmZhMDEwOD4KL0NGIDw8Ci9TdGRDRiA8PA" +
    "ovQXV0aEV2ZW50IC9Eb2NPcGVuCi9DRk0gL0FFU1YyCi9MZW5ndGggMTYKPj4KPj4KL1N0bUYgL1N0ZENGCi9TdHJG" +
    "IC9TdGRDRgo+PgplbmRvYmoKeHJlZgowIDkKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDE1IDAwMDAwIG4gCj" +
    "AwMDAwMDAwNjQgMDAwMDAgbiAKMDAwMDAwMDE2OCAwMDAwMCBuIAowMDAwMDAwMjk2IDAwMDAwIG4gCjAwMDAwMDA0" +
    "NDIgMDAwMDAgbiAKMDAwMDAwMDU3MCAwMDAwMCBuIAowMDAwMDAwNzIxIDAwMDAwIG4gCjAwMDAwMDA3OTEgMDAwMD" +
    "AgbiAKdHJhaWxlcgo8PAovU2l6ZSA5Ci9Sb290IDEgMCBSCi9JRCBbIDwzNjMxMzkzMzMyNjU2NjMzMzEzMTYxNjIz" +
    "OTM2MzE2NjYxNjQ2MzMwNjUzMDM4MzI2MTY0NjYzMTY0NjU2NDYyPiA8MzYzMTM5MzMzMjY1NjYzMzMxMzE2MTYyMz" +
    "kzNjMxNjY2MTY0NjMzMDY1MzAzODMyNjE2NDY2MzE2NDY1NjQ2Mj4gXQovRW5jcnlwdCA4IDAgUgo+PgpzdGFydHhy" +
    "ZWYKMTA5OAolJUVPRgo=",
  aes256r5_secret:
    "JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4KZW5kb2JqCjIgMC" +
    "BvYmoKPDwKL1R5cGUgL1BhZ2VzCi9LaWRzIFsgMyAwIFIgNSAwIFIgXQovQ291bnQgMgovUmVzb3VyY2VzIDw8Ci9G" +
    "b250IDw8Ci9GMSA3IDAgUgo+Pgo+Pgo+PgplbmRvYmoKMyAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMC" +
    "BSCi9NZWRpYUJveCBbIDAgMCA1OTUgODQyIF0KL0NvbnRlbnRzIDQgMCBSCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwK" +
    "L0YxIDcgMCBSCj4+Cj4+Cj4+CmVuZG9iago0IDAgb2JqCjw8Ci9MZW5ndGggOTYKPj4Kc3RyZWFtCj4taVHg9xguoG" +
    "xm0KQFG9Atw/Jl4FEZLTT+shwQQAEvkFxPBZZkPerHfMGokTjvNiqTfpzcE2x2aiucsCkyASiGgbvrzsz1Le3YFWX2" +
    "KETiNUZ0M2bSrO+5/tJu0/w8iQplbmRzdHJlYW0KZW5kb2JqCjUgMCBvYmoKPDwKL1R5cGUgL1BhZ2UKL1BhcmVudC" +
    "AyIDAgUgovTWVkaWFCb3ggWyAwIDAgNTk1IDg0MiBdCi9Db250ZW50cyA2IDAgUgovUmVzb3VyY2VzIDw8Ci9Gb250" +
    "IDw8Ci9GMSA3IDAgUgo+Pgo+Pgo+PgplbmRvYmoKNiAwIG9iago8PAovRmlsdGVyIC9GbGF0ZURlY29kZQovTGVuZ3" +
    "RoIDgwCj4+CnN0cmVhbQon/OzQfBbGkQX0HGrMcTYhkb3raz9fgz2dtf1UVdJSQGw6/yT1V0FXte+eHdl3o0vPg6r0" +
    "eViFGX1T7UC5z5drfNoY809VlT6PNDIc8YdW8QplbmRzdHJlYW0KZW5kb2JqCjcgMCBvYmoKPDwKL1R5cGUgL0Zvbn" +
    "QKL1N1YnR5cGUgL1R5cGUxCi9CYXNlRm9udCAvSGVsdmV0aWNhCj4+CmVuZG9iago4IDAgb2JqCjw8Ci9WIDUKL1Ig" +
    "NQovTGVuZ3RoIDI1NgovUCA0Mjk0OTY3MjkyCi9GaWx0ZXIgL1N0YW5kYXJkCi9PIDw0ZmM1YjYwYjJkOGNlY2RjOT" +
    "RhNGI1ODY4MzFmNGRhODY3NzBlMmVhYWQ3ZGQwNjk3NDZkZmU4YjE4YTgxZjQzOGJkMWJmM2M3MmEwZDBkODcwYTY0" +
    "YTMxODZiOTZmMTg+Ci9VIDxhNDExNjQ2NDBjNjdmZGNlYjgwNGEzZTAzOTJjYTE0MGY5NzNiNDExNDZkYmYzNzAxNT" +
    "AxOGNmZWI4M2MzMDcxZjE2MzU0ZmVlMWVkNjY1NDg4OWRlNTFkN2JiYmZhNDc+Ci9DRiA8PAovU3RkQ0YgPDwKL0F1" +
    "dGhFdmVudCAvRG9jT3BlbgovQ0ZNIC9BRVNWMwovTGVuZ3RoIDMyCj4+Cj4+Ci9TdG1GIC9TdGRDRgovU3RyRiAvU3" +
    "RkQ0YKL09FIDw1YjMzMWNlZDVkMjgxYzFjZWM0YTEwODQxZmZmNTcwZGUyNGFlMGE0OTgxM2ZlYThhOWI1ZTNjZTg1" +
    "NWUxYTE5PgovVUUgPDA3N2JiNjY1MGIyYTQ0NGIwM2FjYjA1YzQzMGY1NWU3ZGFmNmI0OWVhOTU5ODEzYWZhZGM5YW" +
    "I3ZTZiY2NlZGQ+Ci9QZXJtcyA8YTAxYmIxNzYzNzU1MjVjY2M0OTZiNWJhYmQzY2UyMDc+Cj4+CmVuZG9iagp4cmVm" +
    "CjAgOQowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA2NCAwMDAwMCBuIAowMD" +
    "AwMDAwMTY4IDAwMDAwIG4gCjAwMDAwMDAyOTYgMDAwMDAgbiAKMDAwMDAwMDQ0MiAwMDAwMCBuIAowMDAwMDAwNTcw" +
    "IDAwMDAwIG4gCjAwMDAwMDA3MjEgMDAwMDAgbiAKMDAwMDAwMDc5MSAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplID" +
    "kKL1Jvb3QgMSAwIFIKL0lEIFsgPDM2MzEzOTMzMzI2NTY2MzMzMTMxNjE2MjM5MzYzMTY2NjE2NDYzMzA2NTMwMzgz" +
    "MjYxNjQ2NjMxNjQ2NTY0NjI+IDwzNjMxMzkzMzMyNjU2NjMzMzEzMTYxNjIzOTM2MzE2NjYxNjQ2MzMwNjUzMDM4Mz" +
    "I2MTY0NjYzMTY0NjU2NDYyPiBdCi9FbmNyeXB0IDggMCBSCj4+CnN0YXJ0eHJlZgoxMzQ2CiUlRU9GCg==",
  aes256_secret:
    "JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovVHlwZSAvQ2F0YWxvZwovUGFnZXMgMiAwIFIKPj4KZW5kb2JqCjIgMC" +
    "BvYmoKPDwKL1R5cGUgL1BhZ2VzCi9LaWRzIFsgMyAwIFIgNSAwIFIgXQovQ291bnQgMgovUmVzb3VyY2VzIDw8Ci9G" +
    "b250IDw8Ci9GMSA3IDAgUgo+Pgo+Pgo+PgplbmRvYmoKMyAwIG9iago8PAovVHlwZSAvUGFnZQovUGFyZW50IDIgMC" +
    "BSCi9NZWRpYUJveCBbIDAgMCA1OTUgODQyIF0KL0NvbnRlbnRzIDQgMCBSCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwK" +
    "L0YxIDcgMCBSCj4+Cj4+Cj4+CmVuZG9iago0IDAgb2JqCjw8Ci9MZW5ndGggOTYKPj4Kc3RyZWFtCiUbTyFdDkcJZb" +
    "+RJpu8iKFpckw3b3xiciLg+DAADeWlcm9yKMpAkMBCVcLjhqWoKRwateUX3wKWpBTtbd89YaACqTXJdc/jpQDFgT26" +
    "4xN36VodjDvfSxdHp3k4y+jXfQplbmRzdHJlYW0KZW5kb2JqCjUgMCBvYmoKPDwKL1R5cGUgL1BhZ2UKL1BhcmVudC" +
    "AyIDAgUgovTWVkaWFCb3ggWyAwIDAgNTk1IDg0MiBdCi9Db250ZW50cyA2IDAgUgovUmVzb3VyY2VzIDw8Ci9Gb250" +
    "IDw8Ci9GMSA3IDAgUgo+Pgo+Pgo+PgplbmRvYmoKNiAwIG9iago8PAovRmlsdGVyIC9GbGF0ZURlY29kZQovTGVuZ3" +
    "RoIDgwCj4+CnN0cmVhbQrwG44go95B/7dSu4dNTgqltU1SvhXHJ84vxpLBLKy6srNVuGktkD8wHdAiqmXYBd6xpPFY" +
    "htNwe1Nc/kXofUpGiaOiVrP3lOlxgsTYTtZLDwplbmRzdHJlYW0KZW5kb2JqCjcgMCBvYmoKPDwKL1R5cGUgL0Zvbn" +
    "QKL1N1YnR5cGUgL1R5cGUxCi9CYXNlRm9udCAvSGVsdmV0aWNhCj4+CmVuZG9iago4IDAgb2JqCjw8Ci9WIDUKL1Ig" +
    "NgovTGVuZ3RoIDI1NgovUCA0Mjk0OTY3MjkyCi9GaWx0ZXIgL1N0YW5kYXJkCi9PIDw5NmI1YzllMjJhMjQxM2UzNW" +
    "UwZTA0Zjk4YjgyNWMxNjY4ZWMwYjFmOTcwOTY4YWUyODNhMmM3OWY2NzA0ODE1ZTVmNGZmODE2MGMzMzFjYWNiNDE2" +
    "MmFlZDU4NmMyNmU+Ci9VIDxlZDAwYjJkOWUyYjY1NDBkOGQxY2ZmZGRkYzE2OTNhOWI4NGE5ZmU1YzJhNjE2NzRhMz" +
    "VlOTY3OTdiNWQ5YjQwNmNjMTllNDllOTRiMzIwMjMyYjkyYWU5YTQ4YTY4OWU+Ci9DRiA8PAovU3RkQ0YgPDwKL0F1" +
    "dGhFdmVudCAvRG9jT3BlbgovQ0ZNIC9BRVNWMwovTGVuZ3RoIDMyCj4+Cj4+Ci9TdG1GIC9TdGRDRgovU3RyRiAvU3" +
    "RkQ0YKL09FIDw5YTY5ZTg0YTlmMTY1MWY0MjNkZmYyYzJlNjRlMjc4MGZlMjg2ZDdmOTk2MWYwYzBmYjFiMjIzNGQ4" +
    "ODU5NTM3PgovVUUgPDk0YTAzOTRmY2VkNTkzMmM5MjBlODFkMjIwNmZmODQ3NmM0YzM0YTc4Y2QyZjUyZmFlMDIwYz" +
    "E1Njg2YTIyZDA+Ci9QZXJtcyA8ZWIzNzAyYjViNjFkOTk1OGQ2YzkzMTAzOWFhZDc3Mjc+Cj4+CmVuZG9iagp4cmVm" +
    "CjAgOQowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA2NCAwMDAwMCBuIAowMD" +
    "AwMDAwMTY4IDAwMDAwIG4gCjAwMDAwMDAyOTYgMDAwMDAgbiAKMDAwMDAwMDQ0MiAwMDAwMCBuIAowMDAwMDAwNTcw" +
    "IDAwMDAwIG4gCjAwMDAwMDA3MjEgMDAwMDAgbiAKMDAwMDAwMDc5MSAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplID" +
    "kKL1Jvb3QgMSAwIFIKL0lEIFsgPDM2MzEzOTMzMzI2NTY2MzMzMTMxNjE2MjM5MzYzMTY2NjE2NDYzMzA2NTMwMzgz" +
    "MjYxNjQ2NjMxNjQ2NTY0NjI+IDwzNjMxMzkzMzMyNjU2NjMzMzEzMTYxNjIzOTM2MzE2NjYxNjQ2MzMwNjUzMDM4Mz" +
    "I2MTY0NjYzMTY0NjU2NDYyPiBdCi9FbmNyeXB0IDggMCBSCj4+CnN0YXJ0eHJlZgoxMzQ2CiUlRU9GCg==",
};

/** CRC-32 (IEEE), written out because node:zlib only has crc32 from Node 20.15 / 22.2. */
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

const inflate = async (d: Uint8Array) => new Uint8Array(inflateSync(d));
const latin1 = (s: string) => Uint8Array.from(Buffer.from(s, "latin1"));

const streamObj = (content: string | Uint8Array, extra = "") => {
  const bytes = typeof content === "string" ? latin1(content) : content;
  return [latin1(`<< /Length ${bytes.length}${extra} >>\nstream\n`), bytes, latin1("\nendstream")];
};

/**
 * Pages are objects 10, 20, 30… with their content at +1. Shared resources (fonts etc.) are
 * passed as extra objects. `contents` may be a string, raw bytes, or a full Contents value.
 */
function makePdf(
  pages: Array<{ content?: string | Uint8Array; contentsValue?: string; filter?: string }>,
  resources = "<< /Font << /F1 5 0 R >> >>",
  extra: Record<number, Array<Uint8Array> | string> = {},
): Uint8Array {
  const chunks: Uint8Array[] = [];
  const add = (n: number, body: Array<Uint8Array> | string) => {
    chunks.push(latin1(`${n} 0 obj\n`));
    if (typeof body === "string") chunks.push(latin1(body));
    else chunks.push(...body);
    chunks.push(latin1("\nendobj\n"));
  };
  chunks.push(latin1("%PDF-1.4\n"));
  add(1, "<< /Type /Catalog /Pages 2 0 R >>");
  add(
    2,
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${10 * (i + 1)} 0 R`).join(" ")}] /Resources ${resources} >>`,
  );
  add(5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  pages.forEach((p, i) => {
    const n = 10 * (i + 1);
    add(n, `<< /Type /Page /Parent 2 0 R /Contents ${p.contentsValue ?? `${n + 1} 0 R`} >>`);
    if (p.content !== undefined)
      add(n + 1, streamObj(p.content, p.filter ? ` /Filter /${p.filter}` : ""));
  });
  for (const [n, body] of Object.entries(extra)) add(Number(n), body);
  chunks.push(latin1("trailer\n<< /Root 1 0 R >>\n%%EOF\n"));
  return Uint8Array.from(chunks.flatMap((c) => [...c]));
}

async function textOf(
  content: string | Uint8Array,
  opts: Parameters<typeof makePdf>[1] = undefined,
  extra = {},
) {
  const r = await extractPdfText(makePdf([{ content }], opts, extra), inflate);
  expect(r.ok).toBe(true);
  return r.pages[0];
}

/** Minimal reader for the stored ZIP the converter writes: name -> bytes, CRC-checked. */
function readStoredZip(zip: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const eocd = zip.length - 22;
  expect(view.getUint32(eocd, true)).toBe(0x06054b50);
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(p, true)).toBe(0x02014b50);
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen));
    const lName = view.getUint16(local + 26, true);
    const lExtra = view.getUint16(local + 28, true);
    const data = zip.subarray(local + 30 + lName + lExtra, local + 30 + lName + lExtra + size);
    expect(method).toBe(0);
    expect(crc32(data)).toBe(crc);
    out.set(name, data);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe("extractPdfText — layout", () => {
  it("joins lines moved by Td with a newline", async () => {
    expect(await textOf("BT /F1 12 Tf 72 700 Td (Hello) Tj 0 -14 Td (World) Tj ET")).toBe(
      "Hello\nWorld",
    );
  });

  it("inserts a blank line for a gap larger than 1.6 x the font size", async () => {
    // 30 > 12 * 1.6 = 19.2
    expect(await textOf("BT /F1 12 Tf 72 700 Td (One) Tj 0 -30 Td (Two) Tj ET")).toBe("One\n\nTwo");
  });

  it("adds a space between runs moved along the same line", async () => {
    expect(await textOf("BT /F1 12 Tf 72 700 Td (Hello) Tj 40 0 Td (World) Tj ET")).toBe(
      "Hello World",
    );
  });

  it("ignores small vertical shifts (superscripts)", async () => {
    // threshold = max(2, 12 * 0.4) = 4.8
    expect(await textOf("BT /F1 12 Tf 72 700 Td (x) Tj 0 4 Td (2) Tj ET")).toBe("x 2");
  });

  it("reads TJ arrays, turning kerning of -200 or more into a space", async () => {
    expect(await textOf("BT /F1 12 Tf [(Hel) 20 (lo) -250 (World)] TJ ET")).toBe("Hello World");
    expect(await textOf("BT /F1 12 Tf [(Hel) -199 (lo)] TJ ET")).toBe("Hello");
  });

  it("handles T*, TL, TD, Tm, ' and \" line operators", async () => {
    expect(await textOf("BT /F1 10 Tf 14 TL 0 700 Td (a) Tj T* (b) Tj (c) ' 1 2 (d) \" ET")).toBe(
      "a\nb\nc\nd",
    );
    expect(await textOf("BT /F1 10 Tf 0 700 TD (a) Tj 0 -12 TD (b) Tj T* (c) Tj ET")).toBe(
      "a\nb\nc",
    );
    expect(await textOf("BT /F1 10 Tf 1 0 0 1 72 700 Tm (a) Tj 1 0 0 1 72 688 Tm (b) Tj ET")).toBe(
      "a\nb",
    );
  });

  it("skips comments, marked-content dictionaries and inline images", async () => {
    const content =
      "% a comment (not text) Tj\n/P << /MCID 0 >> BDC BT /F1 12 Tf (Tagged) Tj ET EMC\n" +
      "BI /W 2 /H 1 /CS /G /BPC 8 ID \x01\x02 EI\nBT /F1 12 Tf 0 -40 Td (After) Tj ET";
    expect(await textOf(content)).toBe("Tagged\n\nAfter");
  });

  it("tidies trailing spaces and runs of blank lines", async () => {
    expect(
      await textOf("BT /F1 12 Tf 0 700 Td (a  ) Tj 0 -100 Td (b) Tj 0 -100 Td (c) Tj ET"),
    ).toBe("a\n\nb\n\nc");
  });
});

describe("extractPdfText — encodings", () => {
  it("decodes hex strings and literal escapes", async () => {
    expect(await textOf("BT /F1 12 Tf <48656C6C6F> Tj ET")).toBe("Hello");
    expect(await textOf("BT /F1 12 Tf (\\(a\\) \\\\ \\101) Tj ET")).toBe("(a) \\ A");
  });

  it("maps WinAnsi codes, including the 0x80-0x9F block", async () => {
    // \200 = €, \223/\224 = curly double quotes, \351 = é, \227 = em dash
    expect(await textOf("BT /F1 12 Tf (\\200 \\223caf\\351\\224 \\227) Tj ET")).toBe("€ “café” —");
  });

  it("decodes a Type0 font through its ToUnicode CMap (bfchar, bfrange, arrays, ligatures)", async () => {
    const cmap =
      "/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n" +
      "1 begincodespacerange <0000> <FFFF> endcodespacerange\n" +
      "2 beginbfchar <0001> <041F> <0007> <00660069> endbfchar\n" +
      "2 beginbfrange <0002> <0004> <0440> <0005> <0006> [<0438> <0432>] endbfrange\n" +
      "endcmap CMapName currentdict /CMap defineresource pop end end";
    // 0001=П, 0002..0004 = р с т, 0005=и, 0006=в, 0007 = "fi"
    const text = await textOf(
      "BT /F2 12 Tf <0001000200050006000500040007> Tj ET",
      "<< /Font << /F2 6 0 R >> >>",
      {
        6: "<< /Type /Font /Subtype /Type0 /BaseFont /Arial /Encoding /Identity-H /ToUnicode 7 0 R >>",
        7: streamObj(cmap),
      },
    );
    expect(text).toBe("Привитfi");
  });

  it("reads a Flate-compressed ToUnicode stream and content stream", async () => {
    const cmap =
      "begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <41> <0416> endbfchar";
    const content = new Uint8Array(deflateSync(Buffer.from("BT /F3 12 Tf (AA) Tj ET", "latin1")));
    const pdf = makePdf([{ content, filter: "FlateDecode" }], "<< /Font << /F3 8 0 R >> >>", {
      8: "<< /Type /Font /Subtype /TrueType /ToUnicode 9 0 R >>",
      9: streamObj(new Uint8Array(deflateSync(Buffer.from(cmap))), " /Filter /FlateDecode"),
    });
    expect((await extractPdfText(pdf, inflate)).pages).toEqual(["ЖЖ"]);
  });

  it("returns nothing for a Type0 font without ToUnicode", async () => {
    expect(
      await textOf("BT /F2 12 Tf <00010002> Tj ET", "<< /Font << /F2 6 0 R >> >>", {
        6: "<< /Type /Font /Subtype /Type0 /Encoding /Identity-H >>",
      }),
    ).toBe("");
  });

  it("concatenates a Contents array", async () => {
    const pdf = makePdf([{ contentsValue: "[11 0 R 12 0 R]" }], undefined, {
      11: streamObj("BT /F1 12 Tf 0 700 Td (first) Tj"),
      12: streamObj("0 -14 Td (second) Tj ET"),
    });
    expect((await extractPdfText(pdf, inflate)).pages).toEqual(["first\nsecond"]);
  });

  it("extracts text placed through a Form XObject", async () => {
    const pdf = makePdf(
      [{ content: "q /Fm0 Do Q" }],
      "<< /Font << /F1 5 0 R >> /XObject << /Fm0 6 0 R >> >>",
      {
        6: streamObj(
          "BT /F1 12 Tf (inside form) Tj ET",
          " /Type /XObject /Subtype /Form /BBox [0 0 100 100]",
        ),
      },
    );
    expect((await extractPdfText(pdf, inflate)).pages).toEqual(["inside form"]);
  });

  it("does not follow a form that draws itself", async () => {
    const pdf = makePdf(
      [{ content: "/Fm0 Do" }],
      "<< /Font << /F1 5 0 R >> /XObject << /Fm0 6 0 R >> >>",
      {
        6: streamObj(
          "BT /F1 12 Tf (loop) Tj ET /Fm0 Do",
          " /Type /XObject /Subtype /Form /Resources << /Font << /F1 5 0 R >> /XObject << /Fm0 6 0 R >> >>",
        ),
      },
    );
    expect((await extractPdfText(pdf, inflate)).pages).toEqual(["loop"]);
  });
});

describe("extractPdfText — errors", () => {
  it("rejects empty, non-PDF, corrupt, encrypted and page-less files", async () => {
    expect(await extractPdfText(new Uint8Array(), inflate)).toEqual({
      ok: false,
      error: "empty file",
      pages: [],
      unreadable: [],
    });
    expect((await extractPdfText(latin1("PK\x03\x04"), inflate)).error).toBe("not a PDF file");
    expect((await extractPdfText(latin1("%PDF-1.4\n"), inflate)).error).toMatch(/corrupt/);
    const enc = latin1(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 3 0 R >>\n",
    );
    expect((await extractPdfText(enc, inflate)).error).toMatch(/password/);
    const noPages = latin1("%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    expect((await extractPdfText(noPages, inflate)).error).toBe("no pages found");
  });

  it("keeps going when a page has no content or the content cannot be inflated", async () => {
    const pdf = makePdf([
      { contentsValue: "null" },
      { content: "not zlib", filter: "FlateDecode" },
      { content: "BT /F1 12 Tf (ok) Tj ET" },
    ]);
    const r = await extractPdfText(pdf, inflate);
    expect(r.pages).toEqual(["", "", "ok"]);
    expect(r.unreadable).toEqual([2]);
  });
});

describe("pdfToWord", () => {
  it("writes a .docx with one paragraph per line and a page break between pages", async () => {
    const pdf = makePdf([
      { content: "BT /F1 12 Tf 0 700 Td (Tom & Jerry <3) Tj 0 -14 Td (line two) Tj ET" },
      { content: "BT /F1 12 Tf (page two) Tj ET" },
    ]);
    const r = await pdfToWord(pdf, inflate);
    expect(r.ok).toBe(true);
    expect(r.pageCount).toBe(2);
    // words: Tom & Jerry <3 line two page two = 8; chars without whitespace: 24
    expect(r.wordCount).toBe(8);
    expect(r.charCount).toBe("Tom&Jerry<3linetwopagetwo".length);

    const files = readStoredZip(r.docx);
    expect([...files.keys()].sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "docProps/app.xml",
      "docProps/core.xml",
      "word/document.xml",
    ]);
    const xml = new TextDecoder().decode(files.get("word/document.xml"));
    const paras = [...xml.matchAll(/<w:p>(.*?)<\/w:p>|<w:p\/>/g)].map((m) => m[0]);
    expect(paras).toEqual([
      '<w:p><w:r><w:t xml:space="preserve">Tom &amp; Jerry &lt;3</w:t></w:r></w:p>',
      '<w:p><w:r><w:t xml:space="preserve">line two</w:t></w:r></w:p>',
      '<w:p><w:r><w:br w:type="page"/></w:r></w:p>',
      '<w:p><w:r><w:t xml:space="preserve">page two</w:t></w:r></w:p>',
    ]);
    expect(xml).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
  });

  it("leaves the author and application out of the properties unless given", async () => {
    const pdf = makePdf([{ content: "BT /F1 12 Tf (hello) Tj ET" }]);
    const plain = readStoredZip((await pdfToWord(pdf, inflate)).docx);
    const core = new TextDecoder().decode(plain.get("docProps/core.xml"));
    const app = new TextDecoder().decode(plain.get("docProps/app.xml"));
    expect(core).toContain("<dc:title>Converted from PDF</dc:title>");
    expect(core).not.toContain("dc:creator");
    expect(app).not.toContain("<Application>");
    expect(app).toMatch(/<Properties [^>]*><\/Properties>$/);

    const named = readStoredZip(
      (await pdfToWord(pdf, inflate, { creator: "A & B", application: "Tool <1>" })).docx,
    );
    expect(new TextDecoder().decode(named.get("docProps/core.xml"))).toContain(
      "<dc:creator>A &amp; B</dc:creator>",
    );
    expect(new TextDecoder().decode(named.get("docProps/app.xml"))).toContain(
      "<Application>Tool &lt;1&gt;</Application>",
    );
  });

  it("reads past a content stream whose predictor parameters are unusable", async () => {
    const packed = new Uint8Array(deflateSync(Buffer.from("BT /F1 12 Tf (x) Tj ET")));
    for (const columns of ["99999999999999", "0", "-4"]) {
      const r = await extractPdfText(
        makePdf([
          {
            content: packed,
            filter: `FlateDecode /DecodeParms << /Predictor 12 /Columns ${columns} >>`,
          },
          { content: "BT /F1 12 Tf (second) Tj ET" },
        ]),
        inflate,
      );
      expect(r.ok, columns).toBe(true);
      expect(r.pages, columns).toEqual(["", "second"]);
    }
  });

  it("keeps Cyrillic text intact as UTF-8", async () => {
    const pdf = makePdf([{ content: "BT /F2 12 Tf <0001> Tj ET" }], "<< /Font << /F2 6 0 R >> >>", {
      6: "<< /Type /Font /Subtype /Type0 /ToUnicode 7 0 R >>",
      7: streamObj("1 beginbfchar <0001> <0416> endbfchar"),
    });
    const r = await pdfToWord(pdf, inflate);
    const xml = new TextDecoder().decode(readStoredZip(r.docx).get("word/document.xml"));
    expect(xml).toContain(">Ж</w:t>");
  });

  it("reports an image-only PDF", async () => {
    const r = await pdfToWord(makePdf([{ content: "q 100 0 0 100 0 0 cm /Im0 Do Q" }]), inflate);
    expect(r).toMatchObject({ ok: false, pageCount: 1, wordCount: 0 });
    expect(r.error).toMatch(/scanned or image-only/);
    expect(r.docx).toHaveLength(0);
  });

  it("passes on read errors", async () => {
    expect((await pdfToWord(new Uint8Array(), inflate)).error).toBe("empty file");
  });
});

describe("formatFileSize", () => {
  it("formats sizes", () => {
    expect(formatFileSize(-1)).toBe("0 B");
    expect(formatFileSize(1000)).toBe("1000 B");
    expect(formatFileSize(10 * 1024)).toBe("10.0 KB");
  });
});

describe("extractPdfText — /Differences glyph names", () => {
  it("maps codes renamed by /Encoding /Differences, LaTeX style", async () => {
    const text = await textOf(
      "BT /F2 12 Tf (\\014nd \\047t\\020) Tj ET",
      "<< /Font << /F2 6 0 R >> >>",
      {
        6: "<< /Type /Font /Subtype /Type1 /BaseFont /CMR10 /Encoding << /Differences [12 /fi 39 /quoteright 16 /afii10017] >> >>",
      },
    );
    expect(text).toBe("find ’tА");
  });

  it("falls back to WinAnsi for codes the array does not rename", async () => {
    const text = await textOf("BT /F2 12 Tf (abc) Tj ET", "<< /Font << /F2 6 0 R >> >>", {
      6: "<< /Type /Font /Subtype /Type1 /Encoding << /Differences [98 /g123] >> >>",
    });
    expect(text).toBe("abc");
  });

  it("reads a bitmap font's numbered names as codes when its digits are figures, and STIX's capitals", async () => {
    const codes = [48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 97, 98, 101];
    const bitmap = (digit: number) =>
      `<< /Type /Font /Subtype /Type3 /FontMatrix [0.01 0 0 0.01 0 0] /FirstChar 48 /Widths [${Array.from(
        { length: 54 },
        (_, i) => (i < 10 ? digit + i * (digit === 53 ? 0 : 7) : 50),
      ).join(
        " ",
      )}] /Encoding << /Differences [${codes.map((c) => `${c} /a${c}`).join(" ")}] >> /CharProcs << >> >>`;
    const read = (font: string) =>
      textOf("BT /F2 12 Tf (2026 bae) Tj ET", "<< /Font << /F2 6 0 R >> >>", { 6: font });
    // Ten digits of one advance, 0.53 em: a text face's figures.
    expect(await read(bitmap(53))).toBe("2026 bae");
    // Digits of many advances: no evidence, nothing read.
    expect((await read(bitmap(30))).replace(/\s/g, "")).toBe("");
    const cmap =
      "begincodespacerange <00> <FF> endcodespacerange 1 beginbfrange <41> <5A> <E22D> endbfrange";
    const text = await textOf("BT /F2 12 Tf (AL) Tj ET", "<< /Font << /F2 6 0 R >> >>", {
      6: "<< /Type /Font /Subtype /Type1 /BaseFont /ZXAFCH+STIXMathCalligraphy-Regular /ToUnicode 7 0 R >>",
      7: streamObj(cmap),
    });
    expect(text).toBe("𝒜ℒ");
  });

  it("reads MathTime's math italic by its family's table, not by the map of its glyph names", async () => {
    const cmap =
      "begincodespacerange <00> <FF> endcodespacerange 2 beginbfchar <0B> <02DB> <3D> <003D> endbfchar";
    const text = await textOf("BT /F2 12 Tf <0B3D> Tj ET", "<< /Font << /F2 6 0 R >> >>", {
      6: "<< /Type /Font /Subtype /Type1 /BaseFont /YMKGSB+MT2MIT /ToUnicode 7 0 R >>",
      7: streamObj(cmap),
    });
    expect(text).toBe("α/");
  });

  it("reads a map that echoes its codes by the glyph names it contradicts", async () => {
    const cmap =
      "begincodespacerange <00> <FF> endcodespacerange 2 beginbfchar <A1> <00A1> <41> <0041> endbfchar";
    const text = await textOf("BT /F2 12 Tf (\\241A) Tj ET", "<< /Font << /F2 6 0 R >> >>", {
      6: "<< /Type /Font /Subtype /Type3 /BaseFont /Cmsy10 /FontMatrix [0.001 0 0 0.001 0 0] /Encoding << /Differences [161 /minus] >> /CharProcs << >> /ToUnicode 7 0 R >>",
      7: streamObj(cmap),
    });
    expect(text).toBe("−A");
  });

  it("names glyphs the way the Adobe Glyph List does", () => {
    const cases: Array<[string, string | null]> = [
      ["A", "A"],
      ["eacute", "é"],
      ["Udieresis", "Ü"],
      ["Scaron", "Š"],
      ["germandbls", "ß"],
      ["afii10017", "А"],
      ["afii10023", "Ё"],
      ["afii10049", "Я"],
      ["afii10065", "а"],
      ["afii10071", "ё"],
      ["afii10097", "я"],
      ["afii10103", "і"],
      ["afii61352", "№"],
      ["f_f_i", "ffi"],
      ["fi", "fi"],
      ["uni0410", "А"],
      ["uni00410042", "AB"],
      ["u1F600", "😀"],
      ["a.sc", "a"],
      ["one.oldstyle", "1"],
      ["quotedblleft", "“"],
      ["g123", null],
      ["", null],
      ["constructor", null],
    ];
    for (const [name, expected] of cases) expect(glyphNameToUnicode(name), name).toBe(expected);
  });
});

const fromBase64 = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));
const TWO_PAGES = ["Hello from page one\nSecond line", "Compressed page two"];

describe("extractPdfText — encrypted files (opt-in)", () => {
  it("keeps refusing encrypted files when decryption is not asked for", async () => {
    const r = await extractPdfText(fromBase64(ENCRYPTED.rc4_40_empty), inflate);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/password/);
  });

  it("opens copy-protected files (empty user password) with RC4-40 and AES-128", async () => {
    for (const key of ["rc4_40_empty", "aes128_empty"]) {
      const r = await extractPdfText(fromBase64(ENCRYPTED[key]), inflate, undefined, {});
      expect(r.ok, key).toBe(true);
      expect(r.pages, key).toEqual(TWO_PAGES);
    }
  });

  it("opens RC4-128, AES-256 R5 and AES-256 R6 files with the user or the owner password", async () => {
    for (const key of ["rc4_128_secret", "aes256r5_secret", "aes256_secret"]) {
      const data = fromBase64(ENCRYPTED[key]);
      const user = await extractPdfText(data, inflate, undefined, { password: "secret" });
      expect(user.pages, `${key} user`).toEqual(TWO_PAGES);
      const owner = await extractPdfText(data, inflate, undefined, { password: "owner-pw" });
      expect(owner.pages, `${key} owner`).toEqual(TWO_PAGES);
    }
  });

  it("tells a missing password from a wrong one", async () => {
    const data = fromBase64(ENCRYPTED.aes256_secret);
    const none = await extractPdfText(data, inflate, undefined, {});
    expect(none.error).toBe(PASSWORD_REQUIRED);
    const wrong = await extractPdfText(data, inflate, undefined, { password: "nope" });
    expect(wrong.error).toBe(WRONG_PASSWORD);
  });
});

describe("extractPdfText — progress callback", () => {
  it("reports every page with the total", async () => {
    const calls: Array<[number, number]> = [];
    const pdf = makePdf([
      { content: "BT /F1 12 Tf (a) Tj ET" },
      { content: "BT /F1 12 Tf (b) Tj ET" },
    ]);
    await extractPdfText(pdf, inflate, (done, total) => {
      calls.push([done, total]);
    });
    expect(calls).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });
});
