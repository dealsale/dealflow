import { useEffect, useState } from 'react';
import { apiCocina } from '../../lib/api';
import { comandaAutomatica, imprimirComanda, marcarImpresas, yaImpresas } from '../../lib/comanda';

/**
 * Imprime sola la comanda de cada pedido nuevo mientras el panel esté abierto en este computador
 * (en cualquier pantalla, no solo en Cocina). Al prenderlo no imprime los pedidos que ya estaban:
 * solo los que entren desde ese momento.
 */
export function ComandasAuto() {
  const [activa, setActiva] = useState(comandaAutomatica);
  useEffect(() => {
    const cambio = () => setActiva(comandaAutomatica());
    window.addEventListener('df-comanda-auto', cambio);
    window.addEventListener('storage', cambio);
    return () => { window.removeEventListener('df-comanda-auto', cambio); window.removeEventListener('storage', cambio); };
  }, []);

  useEffect(() => {
    if (!activa) return;
    let primera = true;
    let vivo = true;
    const revisar = async () => {
      const r = await apiCocina();
      if (!vivo || !r.data) return;
      const impresas = yaImpresas();
      if (primera) {
        primera = false;
        marcarImpresas(r.data.pedidos.map((p) => p.id).filter((id) => !impresas.has(id)));
        return;
      }
      for (const p of r.data.pedidos) {
        if (p.estado === 'Nuevo' && !impresas.has(p.id)) void imprimirComanda(p, r.data.tienda);
      }
    };
    void revisar();
    const t = setInterval(() => void revisar(), 10000);
    return () => { vivo = false; clearInterval(t); };
  }, [activa]);

  return null;
}
