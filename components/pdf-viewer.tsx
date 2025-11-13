// @ts-nocheck
"use client";

import React, { useState, useEffect, useRef } from "react";
import { Button } from "@heroui/button";
import { Card, CardBody } from "@heroui/card";
import { ScrollShadow } from "@heroui/scroll-shadow";
import { Spinner } from "@heroui/spinner";
import { Tooltip } from "@heroui/tooltip";
import { Input } from "@heroui/input";
import { Divider } from "@heroui/divider";
import { Icon } from "@iconify/react";
import clsx from "clsx";
import { jsPDF } from "jspdf";

const cn = clsx;
import dynamic from "next/dynamic";

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import ReactMarkdown from 'react-markdown';
import { PDFDocument } from 'pdf-lib';
// Tesseract.js se cargará dinámicamente desde CDN para evitar errores de módulo

// Dynamically import react-pdf to avoid SSR issues
let Document: any;
let Page: any;
let pdfjs: any;

// Cargador dinámico de Tesseract.js desde CDN
const loadTesseract = async () => {
  if (typeof window !== 'undefined' && (window as any).Tesseract) {
    return (window as any).Tesseract;
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@4.0.3/dist/tesseract.min.js';
    script.async = true;
    script.onload = () => resolve((window as any).Tesseract);
    script.onerror = () => reject(new Error('No se pudo cargar Tesseract.js desde CDN.'));
    document.head.appendChild(script);
  });
};

interface PDFViewerProps {
  file: File | string;
  className?: string;
}


interface SearchResult {
  pageNumber: number;
  text: string;
  index: number;
}

interface TextHighlight {
  pageNumber: number;
  text: string;
}

export default function PDFViewer({ file, className }: PDFViewerProps) {
  const [numPages, setNumPages] = useState<number>(0);
  const [pageNumber, setPageNumber] = useState<number>(1);
  const [scale, setScale] = useState<number>(1.0);
  const [loading, setLoading] = useState<boolean>(true);
  const [isClient, setIsClient] = useState<boolean>(false);
  const [pdfLoaded, setPdfLoaded] = useState<boolean>(false);
  const [searchText, setSearchText] = useState<string>("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [showSidebar, setShowSidebar] = useState<boolean>(false);
  const [sidebarContentType, setSidebarContentType] = useState<'search' | 'analysis'>('analysis'); // Track what content to show in sidebar
  const [pdfDocument, setPdfDocument] = useState<any>(null);
  const [highlightText, setHighlightText] = useState<string>("");
  const [analysisResult, setAnalysisResult] = useState<string>("");
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [analysisType, setAnalysisType] = useState<string>("general");
  const [apiKey, setApiKey] = useState<string>(process.env.NEXT_PUBLIC_DEFAULT_API_KEY || "");
  const [analysisStep, setAnalysisStep] = useState<string>("");
  const pdfContainerRef = useRef<HTMLDivElement>(null);
  const pageRenderTask = useRef<any>(null); // Track page rendering task

  useEffect(() => {
    setIsClient(true);
    // Load react-pdf modules on client side only
    import("react-pdf").then((module) => {
      Document = module.Document;
      Page = module.Page;
      pdfjs = module.pdfjs;
      pdfjs.GlobalWorkerOptions.workerSrc = `//unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
      setPdfLoaded(true);
    });
    
    // Cleanup function to cancel ongoing tasks
    return () => {
      if (pageRenderTask.current) {
        try {
          pageRenderTask.current.cancel();
        } catch (error) {
          console.log("Error cancelling page render task:", error);
        }
      }
    };
  }, []);
  
  // Cancel render task when page changes
  useEffect(() => {
    if (pageRenderTask.current) {
      try {
        pageRenderTask.current.cancel();
      } catch (error) {
        console.log("Error cancelling page render task:", error);
      }
    }
    
    // Clean up the reference after a short delay to allow new render to start
    const timer = setTimeout(() => {
      pageRenderTask.current = null;
    }, 100);
    
    return () => clearTimeout(timer);
  }, [pageNumber]);

  // Keyboard shortcuts for PDF navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Only handle events when not in an input field
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }

      if (e.key === 'ArrowLeft' && pageNumber > 1) {
        e.preventDefault();
        scrollToPage(pageNumber - 1);
      } else if (e.key === 'ArrowRight' && pageNumber < numPages) {
        e.preventDefault();
        scrollToPage(pageNumber + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        scrollToPage(1);
      } else if (e.key === 'End') {
        e.preventDefault();
        scrollToPage(numPages);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [pageNumber, numPages]);

  function onDocumentLoadSuccess(pdf: any) {
    setNumPages(pdf.numPages);
    setPdfDocument(pdf);
    setLoading(false);
  }

  function onDocumentLoadError(error: Error) {
    // Suppress AbortException as it's expected when navigating quickly
    if (error.name !== 'AbortException') {
      console.error("Error loading PDF:", error);
    } else {
      console.log("PDF loading cancelled (normal when navigating quickly)");
    }
    setLoading(false);
  }

  const goToPreviousPage = () => {
    setPageNumber((prev) => Math.max(1, prev - 1));
  };

  const goToNextPage = () => {
    setPageNumber((prev) => Math.min(numPages, prev + 1));
  };

  const zoomIn = () => {
    setScale((prev) => Math.min(2.5, prev + 0.25));
  };

  const zoomOut = () => {
    setScale((prev) => Math.max(0.5, prev - 0.25));
  };

  const resetZoom = () => {
    setScale(1.0);
  };

  // Heurística para evaluar si el texto es útil (evita falsos vacíos)
  const isMeaningfulText = (t: string) => {
    const s = (t || '').replace(/\s+/g, ' ').trim();
    const len = s.length;
    if (len < 100) return false; // muy corto
    const alphaNum = (s.match(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]/g) || []).length;
    const ratio = alphaNum / len;
    return ratio > 0.2; // densidad mínima de caracteres significativos
  };

  // Cache de texto por página para acelerar búsquedas sucesivas
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());
  // Cache de cajas OCR por página para resaltar coincidencias cuando no hay capa de texto
  const ocrWordBoxesRef = useRef<Map<number, { words: any[]; width: number; height: number; scale: number }>>(new Map());

  // Obtiene texto nativo de la página; si es insuficiente, aplica OCR a esa página
  const getPageTextWithFallback = async (page: any, pageNumber: number): Promise<string> => {
    try {
      const textContent = await page.getTextContent({ normalizeWhitespace: true, disableCombineTextItems: true });
      let currentLine = '';
      const pageLines: string[] = [];
      for (const item of textContent.items as any[]) {
        const str = (item && item.str) ? String(item.str) : '';
        if (!str) continue;
        currentLine += str;
        if ((item as any).hasEOL) {
          pageLines.push(currentLine.trim());
          currentLine = '';
        } else {
          currentLine += ' ';
        }
      }
      if (currentLine.trim()) pageLines.push(currentLine.trim());
      const nativeText = pageLines.join('\n').trim();
      if (isMeaningfulText(nativeText)) return nativeText;
    } catch {
      // Ignorar y pasar a OCR
    }

    // Fallback a OCR por página
    try {
      const Tesseract = await loadTesseract();
      const ocrScale = 2;
      const viewport = page.getViewport({ scale: ocrScale });
      const dataUrl = await renderPageToDataURL(page, ocrScale);
      let result: any;
      try {
        result = await Tesseract.recognize(dataUrl, 'spa', { logger: () => {} });
      } catch {
        result = await Tesseract.recognize(dataUrl, 'eng', { logger: () => {} });
      }
      // Almacena las palabras y dimensiones para resaltar por OCR
      const words = (result?.data?.words || []).map((w: any) => ({
        text: w.text || '',
        bbox: w.bbox || w.line?.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 }
      }));
      ocrWordBoxesRef.current.set(pageNumber, { words, width: viewport.width, height: viewport.height, scale: ocrScale });
      return (result?.data?.text || '').trim();
    } catch (err) {
      console.warn('OCR falló en búsqueda para una página:', err);
      return '';
    }
  };

  const searchInPDF = async () => {
    if (!pdfDocument || !searchText.trim()) {
      setSearchResults([]);
      setHighlightText("");
      return;
    }

    setIsSearching(true);
    setHighlightText(searchText);
    const results: SearchResult[] = [];

    try {
      for (let i = 1; i <= numPages; i++) {
        const page = await pdfDocument.getPage(i);
        // Usa caché si existe
        let pageText = pageTextCacheRef.current.get(i) || '';
        if (!pageText || !isMeaningfulText(pageText)) {
          pageText = await getPageTextWithFallback(page, i);
          if (pageText) pageTextCacheRef.current.set(i, pageText);
        }

        const searchLower = searchText.toLowerCase();
        let index = 0;
        let position = pageText.toLowerCase().indexOf(searchLower, index);

        while (position !== -1) {
          const start = Math.max(0, position - 50);
          const end = Math.min(pageText.length, position + searchText.length + 50);
          const contextText = pageText.substring(start, end);

          results.push({
            pageNumber: i,
            text: contextText,
            index: results.length,
          });

          index = position + searchText.length;
          position = pageText.toLowerCase().indexOf(searchLower, index);
        }
      }

      setSearchResults(results);
      // Automatically show sidebar when search results are found
      if (results.length > 0) {
        setShowSidebar(true);
        setSidebarContentType('search'); // Show search results
      }
    } catch (error) {
      console.error("Error searching PDF:", error);
    } finally {
      setIsSearching(false);
    }
  };

  const goToSearchResult = (result: SearchResult) => {
    setPageNumber(result.pageNumber);
    // Scroll to top when navigating to a search result
    if (pdfContainerRef.current) {
      pdfContainerRef.current.scrollTop = 0;
    }
  };

  const scrollToPage = (pageNumber: number) => {
    setPageNumber(pageNumber);
    // Scroll to top when navigating to a specific page
    if (pdfContainerRef.current) {
      pdfContainerRef.current.scrollTop = 0;
    }
  };

  const downloadAnalysisAsPDF = () => {
    if (!analysisResult) return;
    
    try {
      const doc = new jsPDF();
      
      // Set document properties
      doc.setProperties({
        title: `Análisis de Documento - ${new Date().toLocaleDateString('es-ES')}`,
        subject: 'Análisis de documento PDF',
        author: 'MD Consultoría SC',
        creator: 'Analizador de documentos con AI'
      });
      
      // Add title
      const title = (() => {
        switch (analysisType) {
          case 'general': return 'Análisis General del Documento';
          case 'summary': return 'Resumen Ejecutivo';
          case 'keypoints': return 'Puntos Clave';
          case 'qa': return 'Preguntas y Respuestas';
          default: return 'Análisis del Documento';
        }
      })();
      
      // Add header
      doc.setFontSize(16);
      doc.setFont('helvetica', 'bold');
      doc.text(title, 105, 20, { align: 'center' });
      
      // Add document information
      let docName = 'Documento desconocido';
      if (file instanceof File) {
        docName = file.name;
      } else if (typeof file === 'string') {
        docName = file.split('/').pop() || 'Documento remoto';
      }
      
      doc.setFontSize(10);
      doc.setFont('helvetica', 'normal');
      doc.text(`Documento: ${docName}`, 15, 30);
      doc.text(`Fecha de análisis: ${new Date().toLocaleDateString('es-ES')}`, 15, 35);
      doc.text(`Tipo de análisis: ${title}`, 15, 40);
      
      // Add a line separator
      doc.line(15, 45, 195, 45);
      
      // Process the markdown content for better PDF formatting
      const processedText = analysisResult
        .replace(/#/g, '') // Remove markdown headers
        .replace(/\*\*/g, '') // Remove bold markdown
        .replace(/\*/g, '') // Remove italic markdown
        .replace(/^- /gm, '• ') // Convert markdown bullets to PDF bullets
        .replace(/^## /gm, '\n') // Convert markdown subheaders
        .replace(/^### /gm, '\n') // Convert markdown sub-subheaders
        .trim();
      
      // Add content with better formatting
      doc.setFontSize(11);
      doc.setFont('helvetica', 'normal');
      
      // Split text into lines and add to PDF
      const lines = doc.splitTextToSize(processedText, 180);
      
      // Add content to PDF, handling multiple pages
      let yOffset = 50;
      const pageHeight = doc.internal.pageSize.height;
      const lineHeight = 7; // Approximate line height
      
      lines.forEach((line: string, index: number) => {
        // Check if we need a new page
        if (yOffset > pageHeight - 20) {
          doc.addPage();
          yOffset = 20;
        }
        
        doc.text(line, 15, yOffset);
        yOffset += lineHeight;
      });
      
      // Save the PDF
      const filename = `analisis-documento-${analysisType}-${new Date().getTime()}.pdf`;
      doc.save(filename);
    } catch (error) {
      console.error('Error generating PDF:', error);
      // Fallback: download as text file
      const blob = new Blob([analysisResult], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `analisis-documento-${analysisType}-${new Date().getTime()}.txt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
  };

  const downloadOriginalPDF = async () => {
    try {
      // Handle File objects (uploaded files)
      if (file instanceof File) {
        // Create a URL for the file
        const url = URL.createObjectURL(file);
        
        // Create a temporary anchor element
        const a = document.createElement('a');
        a.href = url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        
        // Clean up
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } 
      // Handle URL strings (remote files)
      else if (typeof file === 'string') {
        // For remote URLs, we need to fetch the file and then download it
        // to ensure we get the complete file, not just open it in a new tab
        try {
          const response = await fetch(file);
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
          }
          
          const blob = await response.blob();
          const url = URL.createObjectURL(blob);
          
          // Create a temporary anchor element
          const a = document.createElement('a');
          a.href = url;
          // Try to extract filename from URL or use a default name
          const fileName = file.split('/').pop() || 'documento.pdf';
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          
          // Clean up
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        } catch (fetchError) {
          // Fallback: Open in new tab if fetch fails
          console.warn('Could not fetch file, opening in new tab instead:', fetchError);
          window.open(file, '_blank');
        }
      }
    } catch (error) {
      console.error('Error downloading PDF:', error);
      alert('Error al descargar el PDF. Por favor, inténtalo de nuevo.');
    }
  };

  const downloadCombinedPDF = async () => {
    if (!file || !analysisResult) return;
    
    try {
      // Create a new PDF document
      const pdfDoc = await PDFDocument.create();
      
      // Copy pages from the original PDF
      if (pdfDocument) {
        // Get the original PDF as a Uint8Array
        let originalPdfBytes: Uint8Array;
        
        if (file instanceof File) {
          originalPdfBytes = new Uint8Array(await file.arrayBuffer());
        } else if (typeof file === 'string') {
          const response = await fetch(file);
          originalPdfBytes = new Uint8Array(await response.arrayBuffer());
        } else {
          throw new Error('Unsupported file type');
        }
        
        // Load the original PDF
        const originalPdf = await PDFDocument.load(originalPdfBytes);
        
        // Copy all pages from the original PDF
        const pages = await pdfDoc.copyPages(originalPdf, originalPdf.getPageIndices());
        pages.forEach(page => pdfDoc.addPage(page));
      }
      
      // Add a new page for the analysis results
      const analysisPage = pdfDoc.addPage();
      const { width, height } = analysisPage.getSize();
      
      // Add title
      const title = (() => {
        switch (analysisType) {
          case 'general': return 'Análisis General del Documento';
          case 'summary': return 'Resumen Ejecutivo';
          case 'keypoints': return 'Puntos Clave';
          case 'qa': return 'Preguntas y Respuestas';
          default: return 'Análisis del Documento';
        }
      })();
      
      // Add document information
      let docName = 'Documento desconocido';
      if (file instanceof File) {
        docName = file.name;
      } else if (typeof file === 'string') {
        docName = file.split('/').pop() || 'Documento remoto';
      }
      
      // Add content to the analysis page (center the title manually)
      const titleWidth = title.length * 10; // Approximate width
      const titleX = (width - titleWidth) / 2;
      
      analysisPage.drawText(title, {
        x: titleX,
        y: height - 50,
        size: 18,
      });
      
      analysisPage.drawText(`Documento: ${docName}`, {
        x: 50,
        y: height - 80,
        size: 12,
      });
      
      analysisPage.drawText(`Fecha de análisis: ${new Date().toLocaleDateString('es-ES')}`, {
        x: 50,
        y: height - 100,
        size: 12,
      });
      
      analysisPage.drawText(`Tipo de análisis: ${title}`, {
        x: 50,
        y: height - 120,
        size: 12,
      });
      
      // Process the analysis text
      const processedText = analysisResult
        .replace(/#/g, '') // Remove markdown headers
        .replace(/\*\*/g, '') // Remove bold markdown
        .replace(/\*/g, '') // Remove italic markdown
        .trim();
      
      // Add the analysis content (simplified for now)
      const contentLines = processedText.split('\n');
      let yOffset = height - 150;
      const lineHeight = 15;
      
      contentLines.forEach(line => {
        if (yOffset < 50) {
          // Would need to add a new page here for longer content
          return;
        }
        
        analysisPage.drawText(line, {
          x: 50,
          y: yOffset,
          size: 10,
        });
        
        yOffset -= lineHeight;
      });
      
      // Save the combined PDF
      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      
      const a = document.createElement('a');
      a.href = url;
      a.download = `documento-con-analisis-${new Date().getTime()}.pdf`;
      document.body.appendChild(a);
      a.click();
      
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating combined PDF:', error);
      alert('Error al generar el PDF combinado. Por favor, inténtalo de nuevo.');
    }
  };

  const customTextRenderer = (textItem: any) => {
    if (!highlightText) return textItem.str;
    
    const text = textItem.str;
    const searchLower = highlightText.toLowerCase();
    const textLower = text.toLowerCase();
    
    if (!textLower.includes(searchLower)) return text;
    
    const parts = [];
    let lastIndex = 0;
    let index = textLower.indexOf(searchLower);
    
    while (index !== -1) {
      if (index > lastIndex) {
        parts.push(text.substring(lastIndex, index));
      }
      parts.push(
        `<mark style="background-color: #ffd700; padding: 2px 0;">${text.substring(index, index + highlightText.length)}</mark>`
      );
      lastIndex = index + highlightText.length;
      index = textLower.indexOf(searchLower, lastIndex);
    }
    
    if (lastIndex < text.length) {
      parts.push(text.substring(lastIndex));
    }
    
    return parts.join("");
  };

  const highlightSearchText = (text: string) => {
    if (!highlightText) return text;
    
    const searchLower = highlightText.toLowerCase();
    const textLower = text.toLowerCase();
    const index = textLower.indexOf(searchLower);
    
    if (index === -1) return text;
    
    return (
      <>
        {text.substring(0, index)}
        <span className="bg-yellow-300 font-semibold">
          {text.substring(index, index + highlightText.length)}
        </span>
        {text.substring(index + highlightText.length)}
      </>
    );
  };

  const getPromptForAnalysisType = (text: string, type: string) => {
    const prompts: Record<string, string> = {
      general: `Analiza el siguiente documento y proporciona un análisis completo. Responde en español con esta estructura usando formato:

# ANÁLISIS GENERAL DEL DOCUMENTO

## 1. RESUMEN EJECUTIVO
- Tema principal del documento
- Objetivos identificados
- Público objetivo potencial

## 2. CONTENIDO PRINCIPAL
- Ideas y argumentos centrales
- Información más relevante
- Datos y estadísticas importantes

## 3. ESTRUCTURA Y ORGANIZACIÓN
- Cómo está organizado el contenido
- Flujo de información
- Calidad de la presentación

## 4. CONCLUSIONES Y RECOMENDACIONES
- Conclusiones principales
- Aplicaciones prácticas
- Sugerencias de mejora

Documento:
${text}`,

      summary: `Proporciona un resumen ejecutivo conciso del siguiente documento. Responde en español con esta estructura usando formato:

# RESUMEN EJECUTIVO

- **OBJETIVO PRINCIPAL**: [Objetivo del documento]
- **PUNTOS CLAVE**: [3-5 puntos más importantes]
- **CONCLUSIONES**: [Conclusiones principales]
- **APLICACIONES**: [Posibles usos o aplicaciones]

Documento:
${text}`,

      keypoints: `Extrae los puntos clave del siguiente documento. Responde en español con esta estructura usando formato:

# PUNTOS CLAVE DEL DOCUMENTO

## 📌 INFORMACIÓN ESENCIAL
- [Lista de puntos importantes]

## 🔍 DATOS RELEVANTES
- [Datos, estadísticas o cifras]

## 💡 CONCLUSIONES PRINCIPALES
- [Conclusiones más significativas]

## 🎯 RECOMENDACIONES
- [Recomendaciones o llamados a la acción]

Documento:
${text}`,

      qa: `Analiza el siguiente documento y genera preguntas y respuestas relevantes. Responde en español usando formato:

# PREGUNTAS Y RESPUESTAS SOBRE EL DOCUMENTO

## ❓ Pregunta 1: [Pregunta importante sobre el contenido]
**Respuesta:** [Respuesta basada en el documento]

## ❓ Pregunta 2: [Otra pregunta relevante]
**Respuesta:** [Respuesta basada en el documento]

## ❓ Pregunta 3: [Pregunta sobre implicaciones]
**Respuesta:** [Respuesta basada en el documento]

## ❓ Pregunta 4: [Pregunta sobre aplicación práctica]
**Respuesta:** [Respuesta basada en el documento]

Documento:
${text}`
    };

    return prompts[type] || prompts.general;
  };

  const extractTextFromPDF = async (pdf: any): Promise<string> => {
    let fullText = '';
    const numPages = pdf.numPages;
    
    for (let i = 1; i <= numPages; i++) {
      const page = await pdf.getPage(i);
      // Normaliza espacios y permite combinación de items de texto para mejorar la coherencia
      const textContent = await page.getTextContent({ normalizeWhitespace: true, disableCombineTextItems: false });

      if (textContent && textContent.items && Array.isArray(textContent.items)) {
        const pageLines: string[] = [];
        let currentLine = '';

        for (const item of textContent.items as any[]) {
          const str = (item && item.str) ? String(item.str) : '';
          if (!str) continue;

          // Construye líneas usando la marca de fin de línea cuando esté disponible
          currentLine += str;
          if (item.hasEOL) {
            pageLines.push(currentLine.trim());
            currentLine = '';
          } else {
            currentLine += ' ';
          }
        }

        if (currentLine.trim()) pageLines.push(currentLine.trim());

        const pageText = pageLines.join('\n');
        fullText += `\n[Página ${i}]\n${pageText}\n`;
      }
    }

    return fullText.trim();
  };

  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  
  const renderAnalysisResult = (text: string) => {
    if (!text) return <p className="text-default-500">No hay resultados para mostrar.</p>;
    
    // Use react-markdown to render the analysis result
    return (
      <div className="prose prose-sm max-w-none">
        <ReactMarkdown
          components={{
            h1: ({node, ...props}) => <h1 className="text-2xl font-bold text-primary mb-4" {...props} />,
            h2: ({node, ...props}) => <h2 className="text-xl font-bold text-primary mb-3" {...props} />,
            h3: ({node, ...props}) => <h3 className="text-lg font-bold text-primary mb-2" {...props} />,
            h4: ({node, ...props}) => <h4 className="text-md font-bold text-primary mb-2" {...props} />,
            h5: ({node, ...props}) => <h5 className="text-sm font-bold text-primary mb-1" {...props} />,
            p: ({node, ...props}) => <p className="text-default-700 mb-2" {...props} />,
            ul: ({node, ...props}) => <ul className="list-disc pl-5 mb-4" {...props} />,
            ol: ({node, ...props}) => <ol className="list-decimal pl-5 mb-4" {...props} />,
            li: ({node, ...props}) => <li className="mb-1" {...props} />,
            strong: ({node, ...props}) => <span className="font-semibold" {...props} />,
            em: ({node, ...props}) => <span className="italic" {...props} />,
          }}
        >
          {text}
        </ReactMarkdown>
      </div>
    );
  };
  
  const analyzeDocument = async (type: string) => {
    if (!pdfDocument) return;
    
    setIsAnalyzing(true);
    setAnalysisType(type);
    // Show sidebar when analysis starts
    setShowSidebar(true);
    setSidebarContentType('analysis'); // Show analysis results
    setAnalysisStep("Extrayendo texto del documento...");
    
    try {
      // Extract text from PDF (texto nativo)
      setAnalysisStep("Extrayendo texto del documento...");
      let text = await extractTextFromPDF(pdfDocument);

      // Heurística para determinar si el texto nativo es útil
      const isMeaningfulText = (t: string) => {
        const s = (t || '').replace(/\s+/g, ' ').trim();
        const len = s.length;
        if (len < 100) return false; // muy corto
        const alphaNum = (s.match(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]/g) || []).length;
        const ratio = alphaNum / len;
        return ratio > 0.2; // densidad de caracteres significativos
      };

      // Si no hay texto nativo o es poco útil, intentar OCR por páginas
      if (!text || !isMeaningfulText(text)) {
        setAnalysisStep(!text || !text.trim() ? "No hay texto nativo, iniciando OCR..." : "Texto nativo escaso, iniciando OCR...");
        const ocrText = await extractTextWithOCR(pdfDocument);
        if (!ocrText || !ocrText.trim()) {
          setAnalysisResult('No se pudo extraer texto del PDF incluso con OCR. El archivo puede estar dañado o no legible.');
          return;
        }
        text = ocrText;
      }
      
      // Limit text to prevent API errors
      const truncatedText = text.length > 30000 
        ? text.substring(0, 30000) + "... [texto truncado]"
        : text;
      
      // Get the appropriate prompt for the analysis type
      setAnalysisStep("Preparando solicitud de análisis...");
      const prompt = getPromptForAnalysisType(truncatedText, type);
      
      // Call Gemini API with retry mechanism and fallback
      const models = [
        'gemini-2.5-flash',
        'gemini-2.0-flash',
        'gemini-1.5-flash'
      ];
      
      let lastError = null;
      let analysisText = '';
      
      for (const model of models) {
        try {
          setAnalysisStep(`Enviando solicitud al modelo ${model}...`);
          const API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
          
          const response = await fetch(API_URL, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              contents: [{
                parts: [{
                  text: prompt
                }]
              }]
            })
          });
          
          if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            lastError = errorData.error?.message || `HTTP ${response.status}: Error en la solicitud a la API`;
            
            // If it's an overload error, try the next model
            if (lastError.includes('overloaded') || lastError.includes('load')) {
              setAnalysisStep(`Modelo ${model} sobrecargado, intentando con el siguiente modelo...`);
              console.log(`Model ${model} is overloaded, trying next model...`);
              // Wait 1 second before trying the next model
              await new Promise(resolve => setTimeout(resolve, 1000));
              continue;
            }
            
            throw new Error(lastError);
          }
          
          setAnalysisStep("Procesando respuesta de la API...");
          const data = await response.json();
          analysisText = data.candidates?.[0]?.content?.parts?.[0]?.text || 'No se pudo obtener una respuesta válida de la API.';
          
          // If we get a successful response, break the loop
          break;
        } catch (error) {
          lastError = (error as Error).message;
          console.log(`Error with model ${model}:`, lastError);
          
          // If it's the last model and still failing, throw the error
          if (model === models[models.length - 1]) {
            throw error;
          }
          
          // Otherwise, continue to the next model
          continue;
        }
      }
      
      setAnalysisStep("Finalizando análisis...");
      setAnalysisResult(analysisText);
      
      // Show the analysis result in the sidebar
      setShowSidebar(true);
      setSidebarContentType('analysis'); // Ensure analysis results are shown
    } catch (error) {
      console.error('Error analyzing document:', error);
      setAnalysisResult('Error al analizar el documento: ' + (error as Error).message);
    } finally {
      setAnalysisStep("");
      setIsAnalyzing(false);
    }
  };

  // Renderiza una página del PDF a imagen y aplica OCR con Tesseract.js
  const renderPageToDataURL = async (page: any, scale = 2): Promise<string> => {
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No se pudo crear el contexto de canvas para OCR');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const renderTask = page.render({ canvasContext: context, viewport });
    await renderTask.promise;
    return canvas.toDataURL('image/png');
  };

  const extractTextWithOCR = async (pdf: any): Promise<string> => {
    let fullText = '';
    const numPages = pdf.numPages;
    const Tesseract = await loadTesseract();
    for (let i = 1; i <= numPages; i++) {
      const page = await pdf.getPage(i);
      setAnalysisStep(`OCR página ${i} de ${numPages}...`);
      try {
        const dataUrl = await renderPageToDataURL(page, 2);
        let result: any;
        try {
          result = await Tesseract.recognize(dataUrl, 'spa', { logger: () => {} });
        } catch (langErr) {
          // fallback si 'spa' no está disponible
          result = await Tesseract.recognize(dataUrl, 'eng', { logger: () => {} });
        }
        const pageText = (result?.data?.text || '').trim();
        if (pageText) {
          fullText += `\n[Página ${i} - OCR]\n${pageText}\n`;
        }
      } catch (err) {
        console.warn(`Error OCR en página ${i}:`, err);
        continue;
      }
    }
    return fullText.trim();
  };

  return (
    <Card className={clsx("w-full h-full", className)}>
      <CardBody className="p-0 flex flex-col h-full">
        {/* Toolbar */}
        <div className="flex flex-col gap-2 px-4 py-3 border-b border-divider bg-default-50">
          <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {/* Page Navigation */}
            <div className="flex items-center gap-1">
              <Tooltip content="Previous Page">
                <Button
                  isIconOnly
                  size="sm"
                  variant="flat"
                  color="primary"
                  isDisabled={pageNumber <= 1}
                  onPress={() => scrollToPage(pageNumber - 1)}
                >
                  <Icon icon="solar:alt-arrow-left-linear" width={18} />
                </Button>
              </Tooltip>
              <div className="flex items-center gap-1 px-2">
                <span className="text-sm font-medium">{pageNumber}</span>
                <span className="text-sm text-default-500">/ {numPages}</span>
              </div>
              <Tooltip content="Next Page">
                <Button
                  isIconOnly
                  size="sm"
                  variant="flat"
                  color="primary"
                  isDisabled={pageNumber >= numPages}
                  onPress={() => scrollToPage(pageNumber + 1)}
                >
                  <Icon icon="solar:alt-arrow-right-linear" width={18} />
                </Button>
              </Tooltip>
            </div>
            
            {/* Download Original PDF Button */}
            <Tooltip content="Descargar PDF Original">
              <Button
                isIconOnly                
                variant="flat"
                color="primary"
                onPress={downloadOriginalPDF}
                isDisabled={!file}
              >
                <Icon icon="solar:cloud-download-linear" width={18} />
              </Button>
            </Tooltip>
          </div>

          {/* Zoom Controls */}
          <div className="flex items-center gap-1">
            <Tooltip content="Zoom Out">
              <Button
                isIconOnly
                size="sm"
                variant="flat"
                color="primary"
                isDisabled={scale <= 0.5}
                onPress={zoomOut}
              > -
                {/* <Icon icon="solar:zoom-out-linear" width={18} /> */}
              </Button>
            </Tooltip>
            <Button
              size="sm"
              variant="flat"
              color="primary"
              className="min-w-16"
              onPress={resetZoom}
            >
              {Math.round(scale * 100)}%
            </Button>
            <Tooltip content="Zoom In">
              <Button
                isIconOnly
                size="sm"
                variant="flat"
                color="primary"
                isDisabled={scale >= 2.5}
                onPress={zoomIn}
              > +
                {/* <Icon icon="solar:zoom-in-linear" width={18} /> */}
              </Button>
            </Tooltip>
          </div>
          </div>
          
          {/* Search Bar */}
          <div className="flex items-center gap-2">
            <Input
              size="sm"
              placeholder="Buscar en el documento..."
              value={searchText}
              onValueChange={setSearchText}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  searchInPDF();
                }
              }}
              startContent={<Icon icon="solar:magnifer-linear" width={18} />}
              classNames={{
                input: "text-sm",
              }}
            />
            <Button
              size="sm"
              color="primary"
              variant="flat"
              isLoading={isSearching}
              onPress={() => {
                searchInPDF();
                // Also show sidebar if there are already search results
                if (searchResults.length > 0) {
                  setShowSidebar(true);
                  setSidebarContentType('search');
                }
              }}
              isDisabled={!searchText.trim()}
            >
              Buscar
            </Button>
            {searchResults.length > 0 && (
              <>
                <Button
                  size="sm"
                  variant="flat"
                  onPress={() => setShowSidebar(!showSidebar)}
                  startContent={<Icon icon="solar:sidebar-linear" width={18} />}
                >
                  {searchResults.length} resultado{searchResults.length !== 1 ? "s" : ""}
                </Button>
                <Button
                  size="sm"
                  variant="flat"
                  color="danger"
                  isIconOnly
                  onPress={() => {
                    setSearchText("");
                    setSearchResults([]);
                    setHighlightText("");
                    // Only hide sidebar if it's currently showing search results
                    if (searchResults.length > 0 && showSidebar) {
                      setShowSidebar(false);
                    }
                  }}
                >
                  <Icon icon="solar:close-circle-linear" width={18} />
                </Button>
              </>
            )}
            {/* Button to toggle between search results and analysis when both are available */}
            {searchResults.length > 0 && analysisResult && (
              <Button
                size="sm"
                variant="flat"
                color="secondary"
                onPress={() => {
                  // Toggle between showing search results and analysis results
                  setSidebarContentType(sidebarContentType === 'search' ? 'analysis' : 'search');
                }}
              >
                {sidebarContentType === 'search' ? 'Ver análisis' : 'Ver búsqueda'}
              </Button>
            )}
          </div>
          
          {/* API Key Input */}
          {/* <div className="flex items-center gap-2 pt-2">
            <Input
              size="sm"
              placeholder={`API Key de Gemini (por defecto: ${DEFAULT_API_KEY.substring(0, 10)}...)`}
              value={apiKey === DEFAULT_API_KEY ? "" : apiKey}
              onValueChange={(value) => setApiKey(value || DEFAULT_API_KEY)}
              className="flex-1"
              classNames={{
                input: "text-sm",
              }}
            />
          </div> */}
          
          {/* Gemini API Analysis Options */}
          <div className="flex flex-wrap gap-2 pt-2">
            <Button 
              size="sm" 
              variant="bordered"
              color="primary"
              onPress={() => analyzeDocument('general')}
              isDisabled={!pdfDocument}
            >
              Análisis General
            </Button>
            <Button 
              size="sm" 
              variant="bordered"
              color="primary"
              onPress={() => analyzeDocument('summary')}
              isDisabled={!pdfDocument}
            >
              Resumen Ejecutivo
            </Button>
            <Button 
              size="sm" 
              variant="bordered"
              color="primary"
              onPress={() => analyzeDocument('keypoints')}
              isDisabled={!pdfDocument}
            >
              Puntos Clave
            </Button>
            <Button 
              size="sm" 
              variant="bordered"
              color="primary"
              onPress={() => analyzeDocument('qa')}
              isDisabled={!pdfDocument}
            >
              Preguntas y respuestas
            </Button>
            <div className="w-full text-[11px] text-default-500 mt-1">
              Si el PDF no tiene texto embebido, se aplicará OCR automáticamente.
            </div>
          </div>
        </div>

        {/* PDF Content with Sidebar */}
        <div className="flex-1 flex overflow-hidden">
          {/* Sidebar */}
          {showSidebar && (
            <div className="w-80 border-r border-divider bg-default-50 flex flex-col">
              <div className="p-4 border-b border-divider flex items-center justify-between">
                <div>
                  {sidebarContentType === 'search' && searchResults.length > 0 ? (
                    <>
                      <div className="flex items-center gap-2">
                        <Icon icon="solar:magnifer-linear" width={16} className="text-primary" />
                        <p className="text-sm font-semibold">Resultados de búsqueda</p>
                      </div>
                      <p className="text-xs text-default-500 mt-1">
                        {searchResults.length} resultado{searchResults.length !== 1 ? "s" : ""} encontrado{searchResults.length !== 1 ? "s" : ""}
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <Icon icon="solar:document-text-linear" width={16} className="text-primary" />
                        <p className="text-sm font-semibold">Análisis del Documento</p>
                      </div>
                      <p className="text-[12px] text-default-500 mt-1">
                        {analysisType === 'general' && 'Análisis General'}
                        {analysisType === 'summary' && 'Resumen Ejecutivo'}
                        {analysisType === 'keypoints' && 'Puntos Clave'}
                        {analysisType === 'qa' && 'Preguntas y Respuestas'}
                      </p>
                    </>
                  )}
                </div>
                <Button
                  isIconOnly
                  size="sm"
                  variant="light"
                  onPress={() => setShowSidebar(false)}
                >
                  <Icon icon="solar:close-circle-linear" width={20} />
                </Button>
              </div>
              <ScrollShadow className="flex-1 p-2">
                {sidebarContentType === 'search' && searchResults.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    {searchResults.map((result) => (
                      <Card
                        key={result.index}
                        isPressable
                        onPress={() => goToSearchResult(result)}
                        className="shadow-sm hover:shadow-md transition-shadow"
                      >
                        <CardBody className="p-3">
                          <div className="flex items-start gap-2">
                            <Icon
                              className="text-primary flex-shrink-0 mt-1"
                              icon="solar:document-text-linear"
                              width={16}
                            />
                            <div className="flex-1 min-w-0">
                              <p className="text-[12px] font-semibold text-primary mb-1">
                                Página {result.pageNumber}
                              </p>
                              <p className="text-[11px] text-default-600 line-clamp-3">
                                ...{result.text}...
                              </p>
                            </div>
                          </div>
                        </CardBody>
                      </Card>
                    ))}
                  </div>
                ) : (
                  <div className="p-4">
                    <div className="mb-4">
                      <div className="flex justify-between items-start">
                          <div>
                          <h3 className="text-sm font-bold mb-1">
                            {analysisType === 'general' && 'Análisis General'}
                            {analysisType === 'summary' && 'Resumen Ejecutivo'}
                            {analysisType === 'keypoints' && 'Puntos Clave'}
                            {analysisType === 'qa' && 'Preguntas y Respuestas'}
                          </h3>
                          <div className="h-1 w-12 bg-primary rounded-full"></div>
                        </div>
                        <div className="flex flex-col gap-2">
                          <Button 
                            size="sm" 
                            variant="flat" 
                            onPress={downloadAnalysisAsPDF}
                            isDisabled={!analysisResult}
                          >
                            Descargar Análisis
                          </Button>                          
                        </div>
                      </div>
                    </div>
                    
                    {isAnalyzing ? (
                      <Card className="shadow-sm">
                        <CardBody className="flex flex-col items-center justify-center py-8">
                          <Spinner size="lg" color="primary" />
                          <p className="mt-4 text-xs text-default-500">{analysisStep || "Analizando documento..."}</p>
                          <p className="text-xs text-default-400 mt-2">Esto puede tardar unos segundos</p>
                        </CardBody>
                      </Card>
                    ) : (
                      <Card className="shadow-sm">
                        <CardBody className="p-4">
                          <div className="prose prose-sm max-w-none">
                            {analysisResult ? renderAnalysisResult(analysisResult) : (
                              <p className="text-default-500 text-center py-4">
                                No se recibió una respuesta válida del análisis.
                              </p>
                            )}
                          </div>
                        </CardBody>
                      </Card>
                    )}
                  </div>
                )}
              </ScrollShadow>
            </div>
          )}

        {/* PDF Viewer */}
        <ScrollShadow 
              className="flex-1 flex items-start justify-center bg-default-100 p-4 overflow-auto"
              orientation="vertical"
              hideScrollBar={false}
              size={200}
            >
          <div className="relative" style={{ scrollBehavior: 'smooth' }} ref={pdfContainerRef}>
            {!isClient || !pdfLoaded ? (
              <div className="flex items-center justify-center min-h-[600px]">
                <Spinner size="lg" color="primary" />
              </div>
            ) : (
              <>
                {loading && (
                  <div className="flex items-center justify-center min-h-[600px]">
                    <Spinner size="lg" color="primary" />
                  </div>
                )}
                <Document
                  file={file}
                  onLoadSuccess={onDocumentLoadSuccess}
                  onLoadError={onDocumentLoadError}
                  loading={
                    <div className="flex items-center justify-center min-h-[600px]">
                      <Spinner size="lg" color="primary" />
                    </div>
                  }
                >
                  <div className="shadow-lg rounded-lg overflow-hidden bg-white relative">
                    <Page
                      pageNumber={pageNumber}
                      scale={scale}
                      renderTextLayer={true}
                      renderAnnotationLayer={true}
                      customTextRenderer={highlightText ? customTextRenderer : undefined}
                      onGetTextSuccess={(textLayerItem: any) => {
                        // Store reference to text layer render task
                        if (textLayerItem && textLayerItem.task) {
                          pageRenderTask.current = textLayerItem.task;
                        }
                      }}
                      onError={(error: Error) => {
                        // Suppress AbortException as it's expected when navigating quickly
                        if (error.name !== 'AbortException') {
                          console.error("Error rendering PDF page:", error);
                        } else {
                          console.log("PDF page rendering cancelled (normal when navigating quickly)");
                        }
                      }}
                    />
                    {/* Capa de resaltado por OCR cuando no hay capa de texto útil */}
                    {highlightText && (() => {
                      const entry = ocrWordBoxesRef.current.get(pageNumber);
                      if (!entry) return null;
                      const searchLower = highlightText.toLowerCase();
                      const matches = entry.words.filter((w: any) => (w.text || '').toLowerCase().includes(searchLower));
                      if (matches.length === 0) return null;
                      const w = entry.width;
                      const h = entry.height;
                      return (
                        <div className="absolute inset-0 pointer-events-none">
                          {matches.map((m: any, idx: number) => {
                            const { x0, y0, x1, y1 } = m.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 };
                            const left = (x0 / w) * 100;
                            const top = (y0 / h) * 100;
                            const width = ((x1 - x0) / w) * 100;
                            const height = ((y1 - y0) / h) * 100;
                            return (
                              <div
                                key={`ocr-hl-${idx}`}
                                style={{
                                  position: 'absolute',
                                  left: `${left}%`,
                                  top: `${top}%`,
                                  width: `${width}%`,
                                  height: `${height}%`,
                                  backgroundColor: 'rgba(255, 215, 0, 0.35)',
                                  border: '2px solid #ffd700',
                                  borderRadius: '2px'
                                }}
                              />
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                </Document>
              </>
            )}
          </div>
        </ScrollShadow>
        </div>
      </CardBody>
    </Card>
  );
}
