# Vigia de fora do Grão

Confere o Grão (GRAO) a partir dos computadores do GitHub, sem depender do servidor de graocripto.com.br:
o contrato, cada registro da fila, se o site mudou, e, a cada 3 horas, a conferência completa desde o bloco 1.
Não tem chave nenhuma e não mexe em saldo: só avisa o responsável. O resultado de cada execução é público, na
aba **Actions**.

`vigia-fora.mjs` é montado a partir de `vigia-fora/vigia-fora.mjs` de https://github.com/GraoCripto/grao

---

Independent watcher for Grão (GRAO), running on GitHub, away from the project's server. It checks the contract,
every queued registration, whether the site changed and, every 3 hours, redoes the full verification from block 1.
It holds no keys and cannot move any balance; it only alerts. Every run is public in the **Actions** tab.
