"use client";

import { useEffect, useRef } from "react";
import type { Map as LeafletMap } from "leaflet";
import type { NearbyStore, Point } from "@/lib/domain";
import "leaflet/dist/leaflet.css";

type Props = {
  point?:Point; stores?:NearbyStore[]; selected?:string; onPick:(point:Point) => void; onStore?:(id:string) => void;
};

export function LocationMap(props:Props) {
  const node = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap>(null);
  const current = useRef(props);
  current.current = props;
  const { point,stores,selected } = props;
  useEffect(() => {
    let cancelled = false;
    let resize:ResizeObserver | undefined;
    void import("leaflet").then(L => {
      if (cancelled || !node.current) return;
      const initial = current.current.point;
      const view = L.map(node.current,{ scrollWheelZoom:false }).setView(initial ? [initial.lat,initial.lon] : [20.6,79.0],initial ? 14 : 5);
      map.current = view;
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{
        maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(view);
      view.on("click",event => current.current.onPick({
        lat:+event.latlng.lat.toFixed(6),lon:+L.Util.wrapNum(event.latlng.lng,[-180,180]).toFixed(6),
      }));
      const repaint = () => {
        if (!map.current) return;
        markers.clearLayers();
        const { point, stores, selected } = current.current;
        if (point) {
          const origin = L.circleMarker([point.lat,point.lon],{ radius:9,color:"#fff",weight:3,fillColor:"#155dc7",fillOpacity:1 });
          origin.bindTooltip("Your delivery point").addTo(markers);
          if (!view.getBounds().pad(-0.15).contains([point.lat,point.lon]) || view.getZoom() < 11) view.setView([point.lat,point.lon],14);
        }
        for (const store of stores ?? []) {
          const label = document.createElement("span");
          label.textContent = store.name;
          L.circleMarker([store.lat,store.lon],{ radius:store.id===selected ? 10 : 7,color:"#fff",weight:2,fillColor:"#28654d",fillOpacity:1 })
            .bindTooltip(label).on("click",event => {
              L.DomEvent.stop(event.originalEvent);
              current.current.onStore?.(store.id);
            }).addTo(markers);
        }
      };
      const markers = L.layerGroup().addTo(view);
      view.on("kc:update",repaint);
      resize = new ResizeObserver(() => view.invalidateSize());
      resize.observe(node.current);
      repaint();
    });
    return () => { cancelled = true; resize?.disconnect();map.current?.remove();map.current=null; };
  },[]);
  useEffect(() => { map.current?.fire("kc:update"); },[point,stores,selected]);
  return <div ref={node} className="location-map" aria-label="Map of the delivery point and nearby stores" />;
}
