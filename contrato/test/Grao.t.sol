// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Grao} from "../src/Grao.sol";

contract GraoTest is Test {
    Grao grao;
    address servidor = address(0x5E);
    address guardiao = address(0x6A);
    address ana = address(0xA1);
    address bia = address(0xB1);
    address loja = address(0x10);
    address ladrao = address(0xBAD);
    uint256 constant T0 = 1_800_000_000;
    uint256 constant ESPERA = 30_000; // 500 blocos, como na rede real
    bytes32 constant HB = keccak256("bloco");

    function setUp() public {
        vm.warp(T0);
        grao = new Grao(address(this), servidor, guardiao, T0, ESPERA);
    }

    // ----------------------------------------------------------- utilitários

    function folha(address c, uint256 t) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(c, t))));
    }

    function par(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    /// propõe pelo servidor, espera e faz valer
    function registra(uint64 blocos, uint256 dist, bytes32 r, bytes32 h) internal {
        vm.prank(servidor);
        grao.publicar(blocos, dist, r, h, "");
        vm.warp(block.timestamp + ESPERA);
        assertTrue(grao.efetivar());
    }

    /// registra uma árvore de 2 folhas (ana, bia) e devolve as provas
    function registra2(uint64 blocos, uint256 tA, uint256 tB) internal returns (bytes32[] memory pA, bytes32[] memory pB) {
        bytes32 fA = folha(ana, tA);
        bytes32 fB = folha(bia, tB);
        registra(blocos, tA + tB, par(fA, fB), HB);
        pA = new bytes32[](1); pA[0] = fB;
        pB = new bytes32[](1); pB[0] = fA;
    }

    // ----------------------------------------------------------------- curva (igual à versão anterior)

    function test_nomeSimbolo() public view {
        assertEq(grao.symbol(), "GRAO");
        assertEq(grao.name(), unicode"Grão");
        assertEq(grao.decimals(), 18);
        assertEq(grao.totalSupply(), 0, "lancamento justo: zero em circulacao");
        assertEq(grao.espera(), ESPERA);
        assertEq(grao.guardiao(), guardiao);
        assertEq(grao.cossignatario(), address(0), "cossignatario comeca desligado");
    }

    function test_curva() public view {
        assertEq(grao.emissaoAte(0), 0);
        uint256 r1 = grao.recompensaDoBloco(1);
        assertApproxEqRel(r1, 6_593.8e18, 0.001e18, "primeiro bloco ~6.594 GRAO");
        assertApproxEqRel(grao.emissaoAte(1_051_200), 5_000_000_000e18, 1e9, "meia-vida: metade");
        assertApproxEqRel(grao.emissaoAte(2_102_400), 7_500_000_000e18, 1e9, "duas meias-vidas: 75%");
        assertApproxEqRel(grao.recompensaDoBloco(1_051_200), r1 / 2, 0.0001e18, "recompensa cai pela metade");
        assertLe(grao.emissaoAte(type(uint64).max), grao.MAXIMO(), "nunca passa de 10 bilhoes");
        assertEq(grao.emissaoAte(100 * 1_051_200), grao.MAXIMO());
    }

    function test_curvaIgualAoContratoAnterior() public view {
        // valores lidos do contrato anterior (0xcc7d… na Base, versão 2) em 05/12/2026
        assertEq(grao.emissaoAte(1), 6593863698950000000000);
        assertEq(grao.emissaoAte(50), 329687858821670000000000);
        assertEq(grao.emissaoAte(1440), 9490660373743320000000000);
        assertEq(grao.emissaoAte(1_051_200), 5000000000000000000000000000);
        assertEq(grao.emissaoAte(5_000_000), 9630035359253028670000000000);
        assertEq(grao.emissaoAte(80_000_000), 10000000000000000000000000000);
    }

    function testFuzz_curvaMonotona(uint64 n) public view {
        n = uint64(bound(n, 1, 80_000_000));
        assertGe(grao.emissaoAte(n), grao.emissaoAte(n - 1));
        assertLe(grao.emissaoAte(n), grao.MAXIMO());
        if (n > 1) assertLe(grao.recompensaDoBloco(n), grao.recompensaDoBloco(n - 1) + 1e11);
    }

    // ------------------------------------------------------------- proposta e espera

    function test_soServidorPropoe() public {
        vm.warp(T0 + 600);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        vm.prank(ana);
        grao.publicar(1, 1, bytes32(uint256(1)), HB, "");
    }

    function test_registroSoValeDepoisDaEspera() public {
        vm.warp(T0 + 3600);
        uint256 lim = grao.emissaoAte(3);
        bytes32 fA = folha(ana, lim);
        bytes32[] memory pA = new bytes32[](1); pA[0] = folha(bia, 0);
        vm.expectEmit(true, false, false, true);
        emit Grao.Proposto(1, 3, lim, par(fA, pA[0]), HB, uint64(T0 + 3600 + ESPERA));
        vm.prank(servidor);
        grao.publicar(3, lim, par(fA, pA[0]), HB, "");
        assertEq(grao.epoca(), 0, "proposta ainda nao vale");
        assertEq(grao.raiz(), bytes32(0));

        // durante a espera: o saque com a raiz nova não passa
        vm.warp(T0 + 3600 + ESPERA - 1);
        vm.expectRevert(Grao.ProvaInvalida.selector);
        grao.sacar(ana, lim, pA);
        assertFalse(grao.efetivar());

        // acabou a espera: o próprio saque faz o registro valer
        vm.warp(T0 + 3600 + ESPERA);
        (uint64 ep,, , bytes32 r,) = grao.registroEmVigor();
        assertEq(ep, 1, "a consulta ja mostra o registro novo");
        assertEq(r, par(fA, pA[0]));
        vm.expectEmit(true, false, false, true);
        emit Grao.Publicado(1, 3, lim, par(fA, pA[0]), HB);
        grao.sacar(ana, lim, pA);
        assertEq(grao.balanceOf(ana), lim);
        assertEq(grao.epoca(), 1);
        assertEq(grao.hashBloco(), HB);
    }

    function test_filaVariasPropostasEsperando() public {
        vm.warp(T0 + 3600);
        vm.prank(servidor);
        grao.publicar(10, 1, bytes32(uint256(1)), HB, "");
        vm.warp(T0 + 7200);
        vm.prank(servidor);
        grao.publicar(70, 2, bytes32(uint256(2)), HB, ""); // entra com a primeira ainda esperando
        (uint64 ev, uint64 ult) = grao.fila();
        assertEq(ev, 0);
        assertEq(ult, 2);
        (,, uint64 v2,,,) = grao.propostas(2);
        assertEq(v2, T0 + 7200 + ESPERA, "cada uma vale espera depois de proposta");
        // a primeira vale sozinha, sem esperar a segunda
        vm.warp(T0 + 3600 + ESPERA);
        (uint64 ep,,, bytes32 r,) = grao.registroEmVigor();
        assertEq(ep, 1);
        assertEq(r, bytes32(uint256(1)));
        assertTrue(grao.efetivar());
        assertEq(grao.epoca(), 1);
        assertEq(grao.ultimaProposta(), 2);
        assertFalse(grao.efetivar(), "a segunda ainda espera");
        vm.warp(T0 + 7200 + ESPERA);
        assertTrue(grao.efetivar());
        assertEq(grao.epoca(), 2);
        assertEq(grao.blocos(), 70);
        assertEq(grao.raiz(), bytes32(uint256(2)));
    }

    function test_efetivarVariasDeUmaVez() public {
        for (uint64 i = 1; i <= 3; i++) {
            vm.warp(T0 + i * 3600);
            vm.prank(servidor);
            grao.publicar(i * 10, i, bytes32(uint256(i)), keccak256(abi.encode(i)), "");
        }
        vm.warp(T0 + 3 * 3600 + ESPERA);
        for (uint64 i = 1; i <= 3; i++) {
            vm.expectEmit(true, false, false, true);
            emit Grao.Publicado(i, i * 10, i, bytes32(uint256(i)), keccak256(abi.encode(i)));
        }
        assertTrue(grao.efetivar());
        assertEq(grao.epoca(), 3);
        assertEq(grao.blocos(), 30);
        assertEq(grao.distribuido(), 3);
        assertEq(grao.propostoEm(), T0 + 3 * 3600);
    }

    function test_cancelarDesdeMantemAsAnteriores() public {
        vm.warp(T0 + 3600);
        vm.prank(servidor);
        grao.publicar(10, 1, bytes32(uint256(1)), HB, ""); // certa
        vm.warp(T0 + 4000);
        vm.prank(servidor);
        grao.publicar(60, 9, bytes32(uint256(666)), HB, ""); // falsa (chave roubada)
        vm.warp(T0 + 5000);
        vm.prank(servidor);
        grao.publicar(80, 9, bytes32(uint256(3)), HB, ""); // veio depois da falsa
        vm.expectEmit(true, false, false, true);
        emit Grao.Cancelado(3, bytes32(uint256(3)), guardiao);
        vm.expectEmit(true, false, false, true);
        emit Grao.Cancelado(2, bytes32(uint256(666)), guardiao);
        vm.prank(guardiao);
        grao.cancelarDesde(2);
        assertEq(grao.ultimaProposta(), 1);
        (,, uint64 v2,, bytes32 r2,) = grao.propostas(2);
        assertEq(v2, 0);
        assertEq(r2, bytes32(0));
        // o servidor propõe de novo, com o número 2 e os valores certos (menores que os da falsa)
        vm.prank(servidor);
        grao.publicar(15, 2, bytes32(uint256(2)), HB, "");
        assertEq(grao.ultimaProposta(), 2);
        vm.warp(T0 + 3600 + ESPERA);
        grao.efetivar();
        assertEq(grao.raiz(), bytes32(uint256(1)), "a certa de antes vale na hora dela");
        vm.warp(T0 + 5000 + ESPERA + 1);
        grao.efetivar();
        assertEq(grao.epoca(), 2);
        assertEq(grao.raiz(), bytes32(uint256(2)));
        assertEq(grao.blocos(), 15);
    }

    function test_cancelarDesdeRecusas() public {
        vm.warp(T0 + 3600);
        vm.prank(servidor);
        grao.publicar(10, 1, bytes32(uint256(1)), HB, "");
        vm.prank(servidor);
        grao.publicar(11, 1, bytes32(uint256(2)), HB, "");
        vm.prank(ana);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.cancelarDesde(1);
        vm.prank(servidor);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.cancelarDesde(1);
        vm.prank(guardiao);
        vm.expectRevert(Grao.NadaACancelar.selector);
        grao.cancelarDesde(3);
        vm.prank(guardiao);
        vm.expectRevert(Grao.NadaACancelar.selector);
        grao.cancelarDesde(0);
        // a 1 já valeu: não dá mais para cancelar; a 2 ainda dá
        vm.warp(T0 + 3600 + ESPERA);
        vm.prank(guardiao);
        vm.expectRevert(Grao.NadaACancelar.selector);
        grao.cancelarDesde(1);
        vm.prank(guardiao);
        vm.expectRevert(Grao.NadaACancelar.selector);
        grao.cancelar(); // as duas valeram (propostas no mesmo segundo)
        assertEq(grao.epoca(), 0, "cancelar que falhou nao grava nada");
        (uint64 ep,,,,) = grao.registroEmVigor();
        assertEq(ep, 2);
    }

    function test_filaCheia() public {
        vm.warp(T0 + 3600);
        vm.startPrank(servidor);
        for (uint256 i = 0; i < grao.MAX_FILA(); i++) grao.publicar(1, 0, bytes32(i + 1), HB, "");
        vm.expectRevert(Grao.FilaCheia.selector);
        grao.publicar(1, 0, bytes32(uint256(999)), HB, "");
        vm.stopPrank();
        // quando a primeira vale, abre lugar
        vm.warp(T0 + 3600 + ESPERA);
        vm.prank(servidor);
        grao.publicar(1, 0, bytes32(uint256(999)), HB, "");
        assertEq(grao.epoca(), 64, "todas valeram juntas (mesmo segundo)");
        assertEq(grao.ultimaProposta(), 65);
    }

    function test_naoVoltaAtrasDoFimDaFila() public {
        vm.warp(T0 + 3600);
        vm.startPrank(servidor);
        grao.publicar(10, 100, bytes32(uint256(1)), HB, "");
        vm.expectRevert(Grao.Retrocesso.selector);
        grao.publicar(9, 100, bytes32(uint256(2)), HB, "");
        vm.expectRevert(Grao.Retrocesso.selector);
        grao.publicar(10, 99, bytes32(uint256(2)), HB, "");
        grao.publicar(10, 100, bytes32(uint256(2)), HB, "");
        vm.stopPrank();
    }

    function test_tetoContaDesdeORegistroEmVigor() public {
        vm.warp(T0 + 1 days);
        registra(100, 0, bytes32(uint256(1)), HB); // proposto em T0+1d, vale em T0+1d+ESPERA
        vm.warp(block.timestamp + 3600);
        vm.prank(servidor);
        grao.publicar(150, 0, bytes32(uint256(2)), HB, ""); // fica esperando
        // o teto continua contando a partir do registro EM VIGOR, não da proposta que espera
        uint256 esperado = 100 + (ESPERA + 3600) / 60 + 60;
        assertEq(grao.blocosPermitidos(), esperado);
        vm.prank(servidor);
        vm.expectRevert(Grao.BlocosDemais.selector);
        grao.publicar(uint64(esperado + 1), 0, bytes32(uint256(3)), HB, "");
    }

    function test_suspenderPublicador() public {
        vm.prank(ana);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.suspenderPublicador();
        vm.prank(servidor);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.suspenderPublicador();
        vm.expectEmit(true, false, false, false);
        emit Grao.PublicadorTrocado(address(0));
        vm.prank(guardiao);
        grao.suspenderPublicador();
        assertEq(grao.publicador(), address(0));
        vm.warp(T0 + 3600);
        vm.prank(servidor);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.publicar(1, 0, bytes32(uint256(1)), HB, "");
        vm.prank(address(0));
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.publicar(1, 0, bytes32(uint256(1)), HB, "");
        // só o dono põe um publicador de novo; o guardião não
        vm.prank(guardiao);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.trocarPublicador(guardiao);
        grao.trocarPublicador(servidor);
        vm.prank(servidor);
        grao.publicar(1, 0, bytes32(uint256(1)), HB, "");
        grao.suspenderPublicador(); // o dono também pode
        assertEq(grao.publicador(), address(0));
    }

    function test_cancelar() public {
        vm.warp(T0 + 3600);
        vm.prank(servidor);
        grao.publicar(3, 1, bytes32(uint256(1)), HB, "");
        vm.prank(ana);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.cancelar();
        vm.prank(servidor); // o publicador não cancela
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.cancelar();
        vm.expectEmit(true, false, false, true);
        emit Grao.Cancelado(1, bytes32(uint256(1)), guardiao);
        vm.prank(guardiao);
        grao.cancelar();
        vm.warp(T0 + 3600 + ESPERA * 2);
        assertFalse(grao.efetivar(), "cancelada nunca vale");
        assertEq(grao.epoca(), 0);
        vm.prank(guardiao);
        vm.expectRevert(Grao.NadaACancelar.selector);
        grao.cancelar();
        // o dono também cancela
        vm.prank(servidor);
        grao.publicar(3, 1, bytes32(uint256(1)), HB, "");
        grao.cancelar();
    }

    function test_naoCancelaDepoisQueValeu() public {
        vm.warp(T0 + 3600);
        vm.prank(servidor);
        grao.publicar(3, 1, bytes32(uint256(1)), HB, "");
        vm.warp(T0 + 3600 + ESPERA);
        vm.prank(guardiao);
        vm.expectRevert(Grao.NadaACancelar.selector);
        grao.cancelar();
        (uint64 ep,,,,) = grao.registroEmVigor();
        assertEq(ep, 1, "o registro valeu: cancelar nao desfaz");
    }

    // ------------------------------------------------------------- limites (iguais) e teto novo

    function test_naoInventaBlocos() public {
        vm.warp(T0 + 10 * 60 + 59); // 10 minutos completos
        vm.startPrank(servidor);
        vm.expectRevert(Grao.BlocosDemais.selector);
        grao.publicar(11, 0, bytes32(0), HB, "");
        grao.publicar(10, 0, bytes32(0), HB, "");
        vm.stopPrank();
    }

    function test_tetoPelosMinutosDesdeORegistroAnterior() public {
        // dia 1: 100 blocos minerados e registrados
        vm.warp(T0 + 1 days);
        registra(100, 0, bytes32(uint256(1)), HB); // proposto em T0+1d, vale em T0+2d
        // muitos dias "dormidos" depois: a curva permitiria ~10 mil blocos
        vm.warp(T0 + 8 days);
        assertGt(grao.blocosPossiveis(), 11_000);
        // mas a próxima proposta só pode acrescentar os minutos desde a última proposta (+ folga)
        uint256 permitidos = 100 + (7 days) / 60 + 60;
        assertEq(grao.blocosPermitidos(), permitidos);
        vm.startPrank(servidor);
        vm.expectRevert(Grao.BlocosDemais.selector);
        grao.publicar(uint64(permitidos + 1), 0, bytes32(uint256(2)), HB, "");
        grao.publicar(uint64(permitidos), 0, bytes32(uint256(2)), HB, "");
        vm.stopPrank();
    }

    function test_tetoNoDiaADia() public {
        // registro diário: cada proposta acrescenta no máximo ~1 dia de blocos
        vm.warp(T0 + 10 days);
        registra(5, 0, bytes32(uint256(1)), HB); // proposto em T0+10d
        vm.warp(T0 + 11 days);
        assertEq(grao.blocosPermitidos(), 5 + 1440 + 60);
        vm.prank(servidor);
        vm.expectRevert(Grao.BlocosDemais.selector);
        grao.publicar(5 + 1440 + 61, 0, bytes32(uint256(2)), HB, "");
    }

    function testFuzz_tetoNuncaPassaDosMinutos(uint32 dormido, uint32 depois) public {
        dormido = uint32(bound(dormido, 0, 365 days));
        depois = uint32(bound(depois, 0, 30 days));
        vm.warp(T0 + 3600);
        registra(10, 0, bytes32(uint256(1)), HB);
        vm.warp(T0 + 3600 + uint256(dormido) + uint256(depois));
        uint256 p = grao.blocosPermitidos();
        assertLe(p, grao.blocosPossiveis());
        assertLe(p, 10 + (uint256(dormido) + depois) / 60 + 60);
    }

    function test_naoDistribuiAcimaDaCurva() public {
        vm.warp(T0 + 3600);
        uint256 limite = grao.emissaoAte(5);
        vm.startPrank(servidor);
        vm.expectRevert(Grao.AcimaDaCurva.selector);
        grao.publicar(5, limite + 1, bytes32(uint256(1)), HB, "");
        grao.publicar(5, limite, bytes32(uint256(1)), HB, "");
        vm.stopPrank();
    }

    function test_naoVoltaAtras() public {
        vm.warp(T0 + 3600);
        registra(5, 100, bytes32(uint256(1)), HB);
        vm.startPrank(servidor);
        vm.expectRevert(Grao.Retrocesso.selector);
        grao.publicar(4, 100, bytes32(uint256(1)), HB, "");
        vm.expectRevert(Grao.Retrocesso.selector);
        grao.publicar(5, 99, bytes32(uint256(1)), HB, "");
        vm.stopPrank();
    }

    // ------------------------------------------------------------- o ataque que a versão 3 resolve

    function test_chaveDoServidorRoubadaNaoLevaNada() public {
        // dia normal: ana e bia mineraram e o registro valeu
        vm.warp(T0 + 3600);
        uint256 lim = grao.emissaoAte(50);
        (bytes32[] memory pA, bytes32[] memory pB) = registra2(50, lim / 2, lim / 2);
        grao.sacar(ana, lim / 2, pA);

        // o ladrão pega a chave do servidor e propõe um registro em que ele fica com tudo o que puder
        vm.warp(block.timestamp + 10 days);
        uint64 maximo = uint64(grao.blocosPermitidos());
        uint256 tudo = grao.emissaoAte(maximo);
        bytes32 fL = folha(ladrao, tudo - lim / 2);
        bytes32 fAna = folha(ana, lim / 2);
        vm.prank(servidor); // = quem tem a chave
        grao.publicar(maximo, tudo, par(fL, fAna), keccak256("falso"), "");
        // ele tenta sacar na hora: a raiz falsa ainda não vale
        bytes32[] memory pL = new bytes32[](1); pL[0] = fAna;
        vm.prank(ladrao);
        vm.expectRevert(Grao.ProvaInvalida.selector);
        grao.sacar(ladrao, tudo - lim / 2, pL);
        // enquanto isso, bia saca normalmente pelo registro em vigor
        grao.sacar(bia, lim / 2, pB);
        assertEq(grao.balanceOf(bia), lim / 2);

        // o vigia avisa, o guardião cancela, o dono troca o publicador
        vm.warp(block.timestamp + ESPERA / 2);
        vm.prank(guardiao);
        grao.cancelar();
        grao.trocarPublicador(address(0x5E2));

        // passou a espera e mais: o ladrão não consegue nada
        vm.warp(block.timestamp + 30 days);
        vm.prank(ladrao);
        vm.expectRevert(Grao.ProvaInvalida.selector);
        grao.sacar(ladrao, tudo - lim / 2, pL);
        vm.prank(servidor);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.publicar(maximo, tudo, par(fL, fAna), keccak256("falso"), "");
        assertEq(grao.balanceOf(ladrao), 0);
        assertEq(grao.totalSupply(), lim, "so o que ana e bia mineraram existe");
        assertEq(grao.epoca(), 1);
    }

    function test_ladraoQueTrancaAFilaSoAtrasa() public {
        // o ladrão propõe antes do servidor: o servidor fica esperando até o guardião cancelar
        vm.warp(T0 + 3600);
        vm.prank(servidor);
        grao.publicar(10, 0, bytes32(uint256(666)), HB, "");
        vm.prank(guardiao);
        grao.cancelar();
        vm.prank(servidor);
        grao.publicar(10, 0, bytes32(uint256(1)), HB, ""); // o certo entra
        vm.warp(block.timestamp + ESPERA);
        grao.efetivar();
        assertEq(grao.raiz(), bytes32(uint256(1)));
    }

    // ------------------------------------------------------------- cossignatário (opção C)

    function test_cossignatario() public {
        (address co, uint256 chaveCo) = makeAddrAndKey("cossignatario");
        vm.prank(ana);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.trocarCossignatario(co);
        grao.trocarCossignatario(co);
        vm.warp(T0 + 3600);

        bytes32 r = bytes32(uint256(7));
        // sem assinatura, ou assinada por outro: recusa
        vm.prank(servidor);
        vm.expectRevert(Grao.AssinaturaInvalida.selector);
        grao.publicar(3, 1, r, HB, "");
        (, uint256 chaveOutro) = makeAddrAndKey("outro");
        bytes memory sOutro = _assina(chaveOutro, grao.mensagemDaProposta(3, 1, r, HB));
        vm.prank(servidor);
        vm.expectRevert(Grao.AssinaturaInvalida.selector);
        grao.publicar(3, 1, r, HB, sOutro);
        // assinatura de outra proposta (outra raiz) não serve
        bytes memory sOutraRaiz = _assina(chaveCo, grao.mensagemDaProposta(3, 1, bytes32(uint256(8)), HB));
        vm.prank(servidor);
        vm.expectRevert(Grao.AssinaturaInvalida.selector);
        grao.publicar(3, 1, r, HB, sOutraRaiz);
        // a certa passa
        bytes memory s = _assina(chaveCo, grao.mensagemDaProposta(3, 1, r, HB));
        vm.prank(servidor);
        grao.publicar(3, 1, r, HB, s);
        // a mesma assinatura não serve de novo no registro seguinte (o número do registro está na mensagem)
        vm.warp(block.timestamp + ESPERA);
        grao.efetivar();
        vm.prank(servidor);
        vm.expectRevert(Grao.AssinaturaInvalida.selector);
        grao.publicar(3, 1, r, HB, s);
        // desligar
        grao.trocarCossignatario(address(0));
        vm.prank(servidor);
        grao.publicar(3, 1, r, HB, "");
    }

    function _assina(uint256 chave, bytes32 h) internal pure returns (bytes memory) {
        (uint8 v, bytes32 rr, bytes32 ss) = vm.sign(chave, h);
        return abi.encodePacked(rr, ss, v);
    }

    // ------------------------------------------------------------------ saque

    function test_sacar() public {
        vm.warp(T0 + 3600);
        uint256 lim = grao.emissaoAte(3);
        uint256 tA = (lim * 2) / 3;
        uint256 tB = lim - tA;
        (bytes32[] memory pA, bytes32[] memory pB) = registra2(3, tA, tB);

        vm.prank(bia);
        grao.sacar(ana, tA, pA);
        assertEq(grao.balanceOf(ana), tA);
        assertEq(grao.balanceOf(bia), 0);

        vm.expectRevert(Grao.NadaASacar.selector);
        grao.sacar(ana, tA, pA);

        grao.sacar(bia, tB, pB);
        assertEq(grao.totalSupply(), lim);
        assertLe(grao.totalSupply(), grao.emissaoAte(grao.blocos()));
    }

    function test_provaFalsa() public {
        vm.warp(T0 + 3600);
        (bytes32[] memory pA,) = registra2(2, 100e18, 50e18);
        vm.expectRevert(Grao.ProvaInvalida.selector);
        grao.sacar(ana, 200e18, pA);
        vm.expectRevert(Grao.ProvaInvalida.selector);
        grao.sacar(loja, 100e18, pA);
    }

    function test_saqueAcumulado() public {
        vm.warp(T0 + 3600);
        (bytes32[] memory pA,) = registra2(2, 100e18, 0);
        grao.sacar(ana, 100e18, pA);
        (pA,) = registra2(4, 250e18, 0);
        grao.sacar(ana, 250e18, pA);
        assertEq(grao.balanceOf(ana), 250e18, "recebe so a diferenca");
    }

    // -------------------------------------------------------------- pagamento (igual)

    function _comSaldo() internal returns (uint256 lim) {
        vm.warp(T0 + 3600);
        lim = grao.emissaoAte(2);
        (bytes32[] memory pA,) = registra2(2, lim, 0);
        grao.sacar(ana, lim, pA);
    }

    function test_pagarTudoParaQuemVende() public {
        _comSaldo();
        uint256 antes = grao.totalSupply();
        vm.prank(ana);
        grao.pagar(loja, 100e18, 0, 0, keccak256("pedido-parceiro"));
        assertEq(grao.balanceOf(loja), 100e18);
        assertEq(grao.totalSupply(), antes);
        assertEq(grao.reciclado(), 0);
    }

    function test_pagarMetadeQueimaMetadeMineradores() public {
        _comSaldo();
        uint256 antes = grao.totalSupply();
        vm.prank(ana);
        grao.pagar(loja, 10e18, 5000, 5000, keccak256("pedido-42"));
        assertEq(grao.balanceOf(loja), 0);
        assertEq(antes - grao.totalSupply(), 5e18);
        assertEq(grao.balanceOf(address(grao)), 5e18);
        assertEq(grao.reciclado(), 5e18);
    }

    function test_pagarDivisaoMista() public {
        _comSaldo();
        uint256 antes = grao.totalSupply();
        vm.expectEmit(true, true, true, true);
        emit Grao.Pago(ana, loja, keccak256("p1"), 100e18, 50e18, 25e18, 25e18);
        vm.prank(ana);
        grao.pagar(loja, 100e18, 2500, 2500, keccak256("p1"));
        assertEq(grao.balanceOf(loja), 50e18);
        assertEq(antes - grao.totalSupply(), 25e18);
        assertEq(grao.reciclado(), 25e18);
    }

    function test_pagarArredondamentoFicaComQuemVende() public {
        _comSaldo();
        vm.prank(ana);
        grao.pagar(loja, 3, 3333, 3333, bytes32(0));
        assertEq(grao.balanceOf(loja), 3);
    }

    function test_pagarRecusas() public {
        _comSaldo();
        vm.startPrank(ana);
        vm.expectRevert(Grao.DivisaoInvalida.selector);
        grao.pagar(loja, 1e18, 6000, 5000, bytes32(0));
        vm.expectRevert(Grao.ValorInvalido.selector);
        grao.pagar(loja, 0, 0, 0, bytes32(0));
        vm.expectRevert(Grao.RecebedorInvalido.selector);
        grao.pagar(address(0), 1e18, 0, 0, bytes32(0));
        vm.expectRevert(Grao.RecebedorInvalido.selector);
        grao.pagar(address(grao), 1e18, 0, 0, bytes32(0));
        grao.pagar(address(0), 1e18, 10000, 0, bytes32(0));
        vm.stopPrank();
        vm.expectRevert();
        vm.prank(bia);
        grao.pagar(loja, 1e18, 0, 0, bytes32(0));
    }

    function test_parceiroRecebePorTransferenciaComum() public {
        _comSaldo();
        vm.prank(ana);
        grao.transfer(loja, 7e18);
        assertEq(grao.balanceOf(loja), 7e18);
    }

    function test_recicladoVaiParaMineradoresSemImprimirAMais() public {
        uint256 lim = _comSaldo();
        vm.prank(ana);
        grao.pagar(address(0), 100e18, 5000, 5000, bytes32(0));

        bytes32 fA = folha(ana, lim);
        bytes32 fB = folha(bia, 50e18);
        registra(2, lim + 50e18, par(fA, fB), HB);
        bytes32[] memory pB = new bytes32[](1); pB[0] = fA;
        uint256 antes = grao.totalSupply();
        grao.sacar(bia, 50e18, pB);
        assertEq(grao.balanceOf(bia), 50e18);
        assertEq(grao.totalSupply(), antes, "pago com o reciclado, nada novo impresso");
        assertEq(grao.emitido(), lim);

        bytes32 fB2 = folha(bia, 50e18 + 1);
        vm.expectRevert(Grao.AcimaDaCurva.selector);
        vm.prank(servidor);
        grao.publicar(2, lim + 50e18 + 1, par(fA, fB2), HB, "");
    }

    // ---------------------------------------------------------- administração

    function test_administracao() public {
        vm.expectRevert(Grao.NaoAutorizado.selector);
        vm.prank(ana);
        grao.trocarPublicador(ana);
        grao.trocarPublicador(bia);
        assertEq(grao.publicador(), bia);
        vm.expectRevert(Grao.EnderecoInvalido.selector);
        grao.trocarPublicador(address(0));
        vm.prank(guardiao); // o guardião só cancela
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.trocarGuardiao(guardiao);
        vm.prank(guardiao);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.trocarPublicador(guardiao);
        grao.trocarGuardiao(ana);
        assertEq(grao.guardiao(), ana);
        grao.trocarGuardiao(address(0)); // só o dono cancela
        assertEq(grao.guardiao(), address(0));
        grao.renunciarDono();
        assertEq(grao.dono(), address(0));
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.trocarPublicador(ana);
    }

    function test_construtor() public {
        vm.prank(bia);
        Grao g = new Grao(ana, servidor, guardiao, T0, ESPERA);
        assertEq(g.dono(), ana);
        assertEq(g.propostoEm(), T0);
        vm.expectRevert(Grao.EnderecoInvalido.selector);
        new Grao(address(0), servidor, guardiao, T0, ESPERA);
        vm.expectRevert(Grao.EnderecoInvalido.selector);
        new Grao(ana, address(0), guardiao, T0, ESPERA);
        vm.expectRevert(Grao.ValorInvalido.selector);
        new Grao(ana, servidor, guardiao, T0, 0);
        new Grao(ana, servidor, address(0), T0, ESPERA); // sem guardião: só o dono cancela
    }

    function test_trocaDeDonoEmDoisPassos() public {
        grao.trocarDono(address(0xBAD));
        assertEq(grao.dono(), address(this));
        vm.prank(ana);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.aceitarDono();
        grao.trocarDono(ana);
        vm.prank(address(0xBAD));
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.aceitarDono();
        vm.prank(ana);
        grao.aceitarDono();
        assertEq(grao.dono(), ana);
        assertEq(grao.donoPendente(), address(0));
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.trocarPublicador(bia);
        vm.prank(ana);
        vm.expectRevert(Grao.NaoAutorizado.selector);
        grao.aceitarDono();
    }

    function test_ancoraDoHashDoBloco() public {
        vm.warp(T0 + 600);
        bytes32 h1 = keccak256("bloco 3");
        registra(3, 10, bytes32(uint256(7)), h1);
        assertEq(grao.hashBloco(), h1);
        bytes32 h2 = keccak256("bloco 9");
        registra(9, 20, bytes32(uint256(8)), h2);
        assertEq(grao.hashBloco(), h2);
        assertEq(grao.blocos(), 9);
        assertEq(grao.epoca(), 2);
    }
}

/// Invariante: aconteça o que acontecer (propostas em fila, esperas, cancelamentos, saques, pagamentos),
/// o GRAO em circulação nunca passa da curva, nenhuma proposta vale antes da espera e nenhuma
/// proposta cancelada chega a valer.
contract Manipulador is Test {
    Grao public grao;
    address servidor;
    address guardiao;
    address[3] contas = [address(0xA1), address(0xB1), address(0xC1)];
    mapping(uint64 => uint256[3]) tot; // por número de proposta
    mapping(uint64 => uint64) blk;
    mapping(uint64 => uint64) vale;
    mapping(uint64 => bytes32) raizDe;
    uint256 public valeuAntesDaHora;
    uint256 public raizErrada;
    uint256 public filaGrande;
    uint256 public nPropostas;
    uint256 public nCancelamentos;
    uint256 public nSaques;

    constructor(Grao g, address s, address gd) { grao = g; servidor = s; guardiao = gd; }

    function propor(uint8 quem, uint32 minutos, uint32 nBlocos, uint256 frac) external {
        vm.warp(block.timestamp + uint256(bound(minutos, 0, 600)) * 60);
        _checar();
        grao.efetivar();
        (, uint64 ultima) = grao.fila();
        if (ultima - grao.epoca() >= grao.MAX_FILA()) return;
        uint64 bAnt = blk[ultima];
        uint256 perm = grao.blocosPermitidos();
        if (perm < bAnt) return;
        uint64 novo = uint64(bAnt + bound(nBlocos, 0, perm - bAnt));
        uint256 lim = grao.emissaoAte(novo) + grao.reciclado();
        uint256[3] memory t = tot[ultima];
        uint256 soma = t[0] + t[1] + t[2];
        uint256 extra = lim > soma ? ((lim - soma) * bound(frac, 0, 1e18)) / 1e18 : 0;
        t[quem % 3] += extra;
        bytes32 r = _raiz(t);
        vm.prank(servidor);
        grao.publicar(novo, soma + extra, r, keccak256(abi.encode(novo)), "");
        uint64 n = ultima + 1;
        tot[n] = t;
        blk[n] = novo;
        vale[n] = uint64(block.timestamp + grao.espera());
        raizDe[n] = r;
        nPropostas++;
    }

    function esperar(uint32 segundos) external {
        vm.warp(block.timestamp + bound(segundos, 0, 2 * grao.espera()));
        _checar();
    }

    function cancelarDesde(uint8 x, bool tudo) external {
        _checar();
        grao.efetivar();
        (uint64 ev, uint64 ultima) = grao.fila();
        if (ultima == ev) return;
        vm.prank(guardiao);
        if (tudo) grao.cancelar();
        else grao.cancelarDesde(ev + 1 + uint64(x % (ultima - ev)));
        nCancelamentos++;
        _checar();
    }

    function sacar(uint8 quem) external {
        _checar();
        (uint64 ev,,,,) = grao.registroEmVigor();
        uint256[3] memory t = tot[ev];
        uint256 i = quem % 3;
        if (t[i] <= grao.sacado(contas[i])) return;
        bytes32[] memory p = new bytes32[](i == 2 ? 1 : 2);
        if (i == 0) { p[0] = _f(1, t[1]); p[1] = _f(2, t[2]); }
        else if (i == 1) { p[0] = _f(0, t[0]); p[1] = _f(2, t[2]); }
        else { p[0] = _par(_f(0, t[0]), _f(1, t[1])); }
        grao.sacar(contas[i], t[i], p);
        nSaques++;
    }

    function pagar(uint8 quem, uint256 v, uint16 q, uint16 m) external {
        address c = contas[quem % 3];
        uint256 s = grao.balanceOf(c);
        if (s == 0) return;
        q = uint16(bound(q, 0, 10_000));
        m = uint16(bound(m, 0, 10_000 - q));
        vm.prank(c);
        grao.pagar(contas[(uint256(quem) + 1) % 3], bound(v, 1, s), q, m, bytes32(0));
    }

    /// o registro em vigor é sempre uma proposta que esperou a hora e não foi cancelada
    function _checar() internal {
        (uint64 ev,,, bytes32 r,) = grao.registroEmVigor();
        if (ev > 0 && vale[ev] > block.timestamp) valeuAntesDaHora++;
        if (ev > 0 && raizDe[ev] != r) raizErrada++;
        if (grao.ultimaProposta() - grao.epoca() > grao.MAX_FILA()) filaGrande++;
    }

    function _raiz(uint256[3] memory t) internal view returns (bytes32) {
        return _par(_par(_f(0, t[0]), _f(1, t[1])), _f(2, t[2]));
    }

    function _f(uint256 i, uint256 total) internal view returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(contas[i], total))));
    }

    function _par(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }
}

contract GraoInvariante is Test {
    Grao grao;
    Manipulador m;

    function setUp() public {
        vm.warp(1_800_000_000);
        grao = new Grao(address(this), address(0x5E), address(0x6A), 1_800_000_000, 30_000);
        m = new Manipulador(grao, address(0x5E), address(0x6A));
        targetContract(address(m));
    }

    function invariant_nuncaPassaDaCurva() public view {
        assertLe(grao.emitido(), grao.emissaoAte(grao.blocos()));
        assertLe(grao.totalSupply(), grao.MAXIMO());
        assertLe(grao.pago(), grao.distribuido());
        assertEq(m.valeuAntesDaHora(), 0, "nenhuma proposta vale antes da espera");
        assertEq(m.raizErrada(), 0, "proposta cancelada nunca vale");
        assertEq(m.filaGrande(), 0, "fila nunca passa do maximo");
    }

    function afterInvariant() public view {
        // garante que o teste exercitou de verdade a fila (não passou só pelos "return")
        assertGt(m.nPropostas(), 0);
    }
}
