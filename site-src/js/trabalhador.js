// Web Worker de mineração (formato clássico, para poder ser carregado também pelo selo em outros sites).
import { iniciarTrabalhador } from '../../comum/trabalhador.js';
const receber = iniciarTrabalhador((m) => self.postMessage(m));
self.onmessage = (ev) => receber(ev.data);
